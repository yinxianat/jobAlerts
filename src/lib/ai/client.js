/**
 * The only module that imports @anthropic-ai/sdk (plan §13.1, decision 3). Vendor details
 * verified 2026-11-27 against the Claude API reference: models `claude-opus-5-5` (strong) and
 * `claude-haiku-5-5` (fast); `output_config.effort` always set (Opus 5.5 defaults to medium);
 * strong-tier requests send beta `server-side-fallback-2026-07-01` with `fallbacks: "default"`;
 * no `thinking: {type:"disabled"}`, `budget_tokens`, `temperature`/`top_p`/`top_k`, prefill or
 * forced `tool_choice` (all 400 on these models). SDK timeout is in milliseconds.
 *
 * Every call: budget reservation first (one in-flight call per user, worst-case cost), then the
 * request with an AbortSignal and `maxRetries` lowered to fit the time left (Brief v1 change 31),
 * then `stop_reason` before content. The AiCall row is settled fire-and-forget (AHA rule 6).
 * No feature calls this in phase 1a.
 */
import Anthropic from "@anthropic-ai/sdk";
import { logger } from "../logger.js";
import { redact } from "../redact.js";
import { AI_ATTEMPT_MS, aiRetriesFor } from "../timeouts.js";
import { AiError, OUTCOME_FOR_KIND } from "./errors.js";
import { mockEnabled, mockMessage, MOCK_MODEL } from "./mock.js";
import { costMicros, usageColumns, worstCaseMicros } from "./pricing.js";
import { reserveBudget, settleReservation, recordBlocked } from "./budget.js";

export const DEFAULT_MODELS = Object.freeze({ strong: "claude-opus-5-5", fast: "claude-haiku-5-5" });
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const MAX_PAUSE_CONTINUATIONS = 3;

/**
 * @param {"strong"|"fast"} tier
 * @returns {string} the configured model for a tier
 */
export function modelFor(tier) {
  if (mockEnabled()) return MOCK_MODEL;
  const env = tier === "fast" ? process.env.AI_MODEL_FAST : process.env.AI_MODEL_STRONG;
  return (env ?? "").trim() || DEFAULT_MODELS[tier === "fast" ? "fast" : "strong"];
}

/** @returns {"mock"|"anthropic"|"none"} which backend a call would use (health, diagnostics) */
export function aiBackend() {
  if (mockEnabled()) return "mock";
  return process.env.ANTHROPIC_API_KEY ? "anthropic" : "none";
}

let sdkClient = null;
function sdk() {
  sdkClient ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 0 });
  return sdkClient;
}

/** Test seam: replace the SDK client. @param {object|null} client */
export function _setSdkClient(client) {
  sdkClient = client;
}

function estimateInputTokens(system, messages, tools) {
  return Math.ceil(JSON.stringify([system ?? "", messages ?? [], tools ?? []]).length / 3);
}

/**
 * Classify an SDK error, most specific first (plan §13.1).
 * @param {unknown} err
 * @returns {AiError}
 */
export function classifySdkError(err) {
  if (err instanceof AiError) return err;
  if (err instanceof Anthropic.APIUserAbortError || err?.name === "AbortError" || err?.name === "TimeoutError") {
    return new AiError("INFRASTRUCTURE", { message: "AI request timed out", cause: err });
  }
  if (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.NotFoundError || err instanceof Anthropic.UnprocessableEntityError) {
    // Our request is wrong (a bug), not an outage: log critical so the admin sees it.
    logger.critical("ai", "AI request rejected as invalid", { status: err.status, detail: redact(err.message) });
    return new AiError("INFRASTRUCTURE", { message: "AI request rejected", cause: err });
  }
  return new AiError("INFRASTRUCTURE", { message: "AI service unavailable", cause: err });
}

function textOf(content) {
  return (content ?? []).filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("");
}

function buildParams({ tier, model, system, messages, maxTokens, effort, tools, outputSchema }) {
  const params = {
    model,
    max_tokens: maxTokens,
    system,
    messages,
    output_config: { effort: EFFORTS.has(effort) ? effort : tier === "fast" ? "low" : "medium" },
  };
  if (outputSchema) params.output_config.format = { type: "json_schema", schema: outputSchema };
  if (tools?.length) params.tools = tools;
  if (tier !== "fast") {
    params.betas = [FALLBACK_BETA];
    params.fallbacks = "default";
  }
  return params;
}

function signalWithDeadline(signal, deadlineAt) {
  const remaining = Math.max(1, deadlineAt - Date.now());
  const timeout = AbortSignal.timeout(remaining);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/**
 * One non-streaming call (with pause_turn continuation).
 * @param {{tier:"strong"|"fast", feature:string, userId:string|null, system:unknown, messages:Array<object>, maxTokens:number, effort:string, tools?:Array<object>, outputSchema?:object, validate?:(json:unknown)=>boolean, signal?:AbortSignal, deadlineAt?:number}} input
 * @returns {Promise<{text:string, json?:unknown, blocks:Array<object>, usage:object, model:string, costMicros:number}>}
 * @throws {AiError}
 */
export async function runText(input) {
  const { tier = "strong", feature, userId = null, system, maxTokens = 16000, tools, outputSchema, validate, signal } = input;
  const model = modelFor(tier);
  const deadlineAt = input.deadlineAt ?? Date.now() + AI_ATTEMPT_MS[tier === "fast" ? "fast" : "strong"];
  const reserve = await reserveBudget({
    userId, feature, model, worstCaseMicros: worstCaseMicros(model, { inputTokens: estimateInputTokens(system, input.messages, tools), maxTokens }),
  });
  if (!reserve.ok) {
    recordBlocked({ userId, feature, model, detail: reserve.code }).catch(() => {});
    throw new AiError("BUDGET", { code: reserve.code, retryAfter: reserve.retryAfter });
  }

  const started = Date.now();
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0 };
  let servedModel = model;
  const settle = (outcome, detail) => {
    settleReservation(reserve.reservationId, { outcome, model: servedModel, ...usage, costMicros: costMicros(servedModel, usage), latencyMs: Date.now() - started, detail: detail ? redact(detail).slice(0, 500) : null })
      .catch((err) => logger.error("ai", "AiCall row could not be settled", { detail: err?.message }));
  };

  try {
    let messages = [...input.messages];
    let response;
    for (let turn = 0; ; turn += 1) {
      const params = buildParams({ ...input, tier, model, messages, maxTokens });
      if (mockEnabled()) {
        response = await mockMessage({ system, messages, outputSchema, signal });
      } else {
        const options = { signal: signalWithDeadline(signal, deadlineAt), maxRetries: aiRetriesFor(tier, deadlineAt - Date.now()), timeout: AI_ATTEMPT_MS[tier === "fast" ? "fast" : "strong"] };
        response = tier === "fast" ? await sdk().messages.create(params, options) : await sdk().beta.messages.create(params, options);
      }
      servedModel = response.model || model;
      const u = usageColumns(response.usage);
      for (const k of Object.keys(usage)) usage[k] += u[k];
      if (response.stop_reason === "pause_turn" && turn < MAX_PAUSE_CONTINUATIONS) {
        messages = [...messages, { role: "assistant", content: response.content }];
        continue;
      }
      break;
    }

    // stop_reason before content (decision 3).
    if (response.stop_reason === "refusal") throw new AiError("REFUSAL", { message: "The model declined" });
    const text = textOf(response.content);
    if (response.stop_reason === "max_tokens" && !text.trim()) throw new AiError("INFRASTRUCTURE", { message: "max_tokens with no text" });
    if (!text.trim() && !(response.content ?? []).some((b) => b.type === "tool_use")) throw new AiError("INFRASTRUCTURE", { message: "empty response" });

    let json;
    if (outputSchema) {
      try {
        json = JSON.parse(text);
      } catch {
        throw new AiError("INVALID_OUTPUT", { message: "output is not JSON" });
      }
      if (validate && !validate(json)) throw new AiError("INVALID_OUTPUT", { message: "output failed schema validation" });
    }
    settle("ok");
    return { text, json, blocks: response.content, usage, model: servedModel, costMicros: costMicros(servedModel, usage) };
  } catch (err) {
    const classified = classifySdkError(err);
    settle(OUTCOME_FOR_KIND[classified.kind] ?? "infrastructure", classified.message);
    throw classified;
  }
}

/**
 * Streaming chat for the assistant (phase 1b). Yields text deltas, validated tool uses and a
 * final `done`. Client tools get `eager_input_streaming: true`; every tool input is checked
 * with the tool's `validate` before it is yielded.
 * @param {{tier?:"strong"|"fast", feature:string, userId:string, system:unknown, messages:Array<object>, tools?:Array<{name:string, validate?:(input:unknown)=>boolean}>, effort?:string, maxTokens?:number, signal?:AbortSignal, deadlineAt?:number}} input
 * @returns {AsyncGenerator<{type:"text_delta", text:string}|{type:"tool_use", id:string, name:string, input:unknown}|{type:"done", stopReason:string, usage:object, model:string, costMicros:number}>}
 * @throws {AiError}
 */
export async function* streamChat(input) {
  const { tier = "strong", feature, userId, system, tools = [], signal, maxTokens = 16000 } = input;
  const model = modelFor(tier);
  const deadlineAt = input.deadlineAt ?? Date.now() + AI_ATTEMPT_MS.strong;
  const reserve = await reserveBudget({ userId, feature, model, worstCaseMicros: worstCaseMicros(model, { inputTokens: estimateInputTokens(system, input.messages, tools), maxTokens }) });
  if (!reserve.ok) {
    recordBlocked({ userId, feature, model, detail: reserve.code }).catch(() => {});
    throw new AiError("BUDGET", { code: reserve.code, retryAfter: reserve.retryAfter });
  }
  const started = Date.now();
  let usage = usageColumns(null);
  let servedModel = model;
  const settle = (outcome, detail) => {
    settleReservation(reserve.reservationId, { outcome, model: servedModel, ...usage, costMicros: costMicros(servedModel, usage), latencyMs: Date.now() - started, detail: detail ?? null })
      .catch((err) => logger.error("ai", "AiCall row could not be settled", { detail: err?.message }));
  };
  const validators = new Map(tools.map((t) => [t.name, t.validate]));
  const apiTools = tools.map(({ validate: _v, ...t }) => (t.type ? t : { ...t, eager_input_streaming: true }));

  try {
    if (mockEnabled()) {
      const response = await mockMessage({ system, messages: input.messages, signal });
      if (response.stop_reason === "refusal") throw new AiError("REFUSAL", { message: "The model declined" });
      usage = usageColumns(response.usage);
      yield { type: "text_delta", text: textOf(response.content) };
      settle("ok");
      yield { type: "done", stopReason: response.stop_reason, usage, model: MOCK_MODEL, costMicros: 0 };
      return;
    }
    const params = buildParams({ ...input, tier, model, maxTokens, tools: apiTools });
    const stream = sdk().beta.messages.stream(params, { signal: signalWithDeadline(signal, deadlineAt), maxRetries: 0 });
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta?.type === "text_delta") yield { type: "text_delta", text: event.delta.text };
    }
    const final = await stream.finalMessage();
    servedModel = final.model || model;
    usage = usageColumns(final.usage);
    if (final.stop_reason === "refusal") throw new AiError("REFUSAL", { message: "The model declined" });
    for (const block of final.content ?? []) {
      if (block.type !== "tool_use") continue;
      const check = validators.get(block.name);
      if (!check || !check(block.input)) throw new AiError("INVALID_OUTPUT", { message: "tool input failed validation" });
      yield { type: "tool_use", id: block.id, name: block.name, input: block.input };
    }
    settle("ok");
    yield { type: "done", stopReason: final.stop_reason, usage, model: servedModel, costMicros: costMicros(servedModel, usage) };
  } catch (err) {
    const classified = classifySdkError(err);
    settle(OUTCOME_FOR_KIND[classified.kind] ?? "infrastructure", classified.message);
    throw classified;
  }
}
