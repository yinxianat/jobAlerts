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
 * then `stop_reason` before content. A settle failure is logged, never thrown (AHA rule 6); since phase 2
 * runText/runResearch await the settle, so a caller's next call (gather → extract) never sees its own
 * finished call as in flight (`ai_busy`).
 *
 * Phase 2 (verified 2026-12-03 against @anthropic-ai/sdk 1.14.0 types and the Claude API docs):
 * - `runResearch` uses the server tools in research-limits.js (`web_search_20260209` / `web_fetch_20260209`,
 *   never with `code_execution`). `web_fetch` only fetches URLs already in the conversation. Search results
 *   carry `encrypted_content`, not text; a fetch result is `{type:"web_fetch_result", url, content:document}`
 *   whose document source is `text` (quotable) or `base64` PDF (present, not quotable).
 * - `pause_turn` returns only the new blocks, so every turn's blocks are kept.
 * - Structured output is `output_config.format: {type:"json_schema", schema}`; it is incompatible with
 *   citations, so extraction gets fetched text inside data fences, never cited documents.
 * - Not verified live (no API key): whether dynamic filtering keeps result blocks in `response.content`.
 *   `runResearch` detects it (`hiddenToolResults`) and logs critical; see research-limits.js.
 */
import Anthropic from "@anthropic-ai/sdk";
import { logger } from "../logger.js";
import { redact } from "../redact.js";
import { AI_ATTEMPT_MS, RESEARCH_GATHER_MS, aiRetriesFor } from "../timeouts.js";
import { AiError, OUTCOME_FOR_KIND } from "./errors.js";
import { mockEnabled, mockMessage, mockResearchMessage, MOCK_MODEL } from "./mock.js";
import { costMicros, researchWorstCaseMicros, usageColumns, worstCaseMicros } from "./pricing.js";
import {
  BLOCKED_SEARCH_DOMAINS, GATHER_TOOL_VERSIONS, MAX_CONTENT_TOKENS_CAP, MAX_PAUSE_CONTINUATIONS, MIN_CONTINUATION_MS,
  REPAIR_RETRIES, SEARCH_RESULT_TOKENS, gatherFeature, researchLimits,
} from "./research-limits.js";
import { fenceUntrusted, toolPromptFields } from "./untrusted.js";
import { canonicalUrl } from "../url-canon.js";
import { reserveBudget, settleReservation, recordBlocked } from "./budget.js";

export const DEFAULT_MODELS = Object.freeze({ strong: "claude-opus-5-5", fast: "claude-haiku-5-5" });
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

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

function isSchemaModule(schema) {
  return Boolean(schema && typeof schema === "object" && schema.jsonSchema && typeof schema.validate === "function");
}

/** Check a parsed reply against a schema module or a legacy `validate` predicate. */
function checkOutput(json, outputSchema, validate) {
  if (isSchemaModule(outputSchema)) {
    const result = outputSchema.validate(json);
    return result.ok ? { ok: true, value: result.value } : { ok: false, errors: result.errors };
  }
  if (validate && !validate(json)) return { ok: false, errors: ["output failed schema validation"] };
  return { ok: true, value: json };
}

/** Settle a reservation and wait for it (so the next call by the same caller isn't ai_busy), never throwing. */
async function settleQuietly(reservationId, row) {
  try {
    await settleReservation(reservationId, row);
  } catch (err) {
    logger.error("ai", "AiCall row could not be settled", { detail: err?.message });
  }
}

/**
 * One non-streaming call (with pause_turn continuation). With `outputSchema` it sends
 * `output_config.format`, validates the reply and makes ONE repair call on invalid output (P2-2); the
 * reservation is sized for both calls.
 * @param {{tier:"strong"|"fast", feature:string, userId:string|null, system:unknown, messages:Array<object>, maxTokens:number, effort:string, tools?:Array<object>, outputSchema?:object, validate?:(json:unknown)=>boolean, signal?:AbortSignal, deadlineAt?:number, subjectId?:string|null, mockFeature?:string, inFlightLimit?:number}} input
 *   `outputSchema` is a schema module from ./schemas/*.js (preferred) or a raw JSON schema used with `validate`.
 * @returns {Promise<{text:string, json?:unknown, blocks:Array<object>, usage:object, model:string, costMicros:number, repaired:boolean}>}
 * @throws {AiError}
 */
export async function runText(input) {
  const { tier = "strong", feature, userId = null, system, maxTokens = 16000, tools, outputSchema, validate, signal, subjectId = null, inFlightLimit = 1 } = input;
  const model = modelFor(tier);
  const deadlineAt = input.deadlineAt ?? Date.now() + AI_ATTEMPT_MS[tier === "fast" ? "fast" : "strong"];
  const calls = outputSchema ? 1 + REPAIR_RETRIES : 1;
  const jsonSchema = isSchemaModule(outputSchema) ? outputSchema.jsonSchema : outputSchema;
  const reserve = await reserveBudget({
    userId, feature, model, subjectId, inFlightLimit,
    worstCaseMicros: calls * worstCaseMicros(model, { inputTokens: estimateInputTokens(system, input.messages, tools), maxTokens }),
  });
  if (!reserve.ok) {
    recordBlocked({ userId, feature, model, detail: reserve.code, subjectId }).catch(() => {});
    throw new AiError("BUDGET", { code: reserve.code, retryAfter: reserve.retryAfter });
  }

  const started = Date.now();
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0 };
  let servedModel = model;
  const settle = (outcome, detail) => settleQuietly(reserve.reservationId, {
    outcome, model: servedModel, ...usage, costMicros: costMicros(servedModel, usage), latencyMs: Date.now() - started, detail: detail ? redact(detail).slice(0, 500) : null,
  });

  try {
    let messages = [...input.messages];
    for (let attempt = 0; ; attempt += 1) {
      let response;
      for (let turn = 0; ; turn += 1) {
        const params = buildParams({ ...input, tier, model, messages, maxTokens, outputSchema: jsonSchema });
        if (mockEnabled()) {
          response = await mockMessage({ system, messages, outputSchema, signal, feature: input.mockFeature ?? feature });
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

      if (!outputSchema) {
        await settle("ok");
        return { text, json: undefined, blocks: response.content, usage, model: servedModel, costMicros: costMicros(servedModel, usage), repaired: false };
      }
      let check;
      try {
        check = checkOutput(JSON.parse(text), outputSchema, validate);
      } catch {
        check = { ok: false, errors: ["output is not JSON"] };
      }
      if (check.ok) {
        await settle("ok");
        return { text, json: check.value, blocks: response.content, usage, model: servedModel, costMicros: costMicros(servedModel, usage), repaired: attempt > 0 };
      }
      if (attempt >= REPAIR_RETRIES || deadlineAt - Date.now() < 2000) {
        throw new AiError("INVALID_OUTPUT", { message: `output failed schema validation: ${check.errors.slice(0, 3).join("; ")}` });
      }
      // One repair call: show the model its own reply and the (our-generated) error list. Never prefill.
      messages = [
        ...messages,
        { role: "assistant", content: response.content },
        { role: "user", content: `That reply did not match the required JSON format: ${check.errors.slice(0, 5).join("; ")}. Reply again with only JSON that matches the schema.` },
      ];
    }
  } catch (err) {
    const classified = classifySdkError(err);
    await settle(OUTCOME_FOR_KIND[classified.kind] ?? "infrastructure", classified.message);
    throw classified;
  }
}

/**
 * The server tools for one research feature. Built here, never by callers: web_search with LinkedIn,
 * Indeed and Glassdoor blocked, web_fetch with `max_content_tokens`, and NO code_execution (V1-8).
 * @param {string} feature
 * @returns {Array<object>}
 */
export function researchTools(feature) {
  const limits = researchLimits(feature);
  return [
    { type: GATHER_TOOL_VERSIONS.search, name: "web_search", max_uses: limits.maxSearches, blocked_domains: [...BLOCKED_SEARCH_DOMAINS] },
    { type: GATHER_TOOL_VERSIONS.fetch, name: "web_fetch", max_uses: limits.maxFetches, max_content_tokens: Math.min(limits.maxContentTokens, MAX_CONTENT_TOKENS_CAP) },
  ];
}

/** Block types that mean dynamic filtering ran code over tool results we may not see (V1-8). */
const CODE_RESULT_TYPES = new Set(["code_execution_tool_result", "bash_code_execution_tool_result", "text_editor_code_execution_tool_result", "encrypted_code_execution_result"]);

/**
 * Classify server-tool result blocks by `content.type` (ENG-P2-6, SEC-P2-9). `sources` holds only the
 * `url` of `web_search_result` items and of successful `web_fetch_result`s. URLs inside page text or
 * model text never count. `fetchedText` exists only for documents with a text source.
 * @param {Array<object>} blocks every assistant block of every turn
 * @returns {{sources:Array<object>, toolErrors:Array<{tool:string, errorCode:string}>, searchResultBlocks:number, codeResultBlocks:number}}
 */
export function classifyToolResults(blocks) {
  const byUrl = new Map();
  const toolErrors = [];
  let searchResultBlocks = 0;
  let codeResultBlocks = 0;
  const entry = (url, title) => {
    if (typeof url !== "string") return null;
    const canonical = canonicalUrl(url);
    if (!canonical) return null;
    let e = byUrl.get(url);
    if (!e) {
      e = { url, canonical, title: typeof title === "string" && title ? title.slice(0, 300) : null, via: [], fetched: false, quotable: false };
      byUrl.set(url, e);
    } else if (!e.title && typeof title === "string" && title) {
      e.title = title.slice(0, 300);
    }
    return e;
  };
  for (const block of blocks ?? []) {
    if (CODE_RESULT_TYPES.has(block?.type)) codeResultBlocks += 1;
    if (block?.type === "web_search_tool_result") {
      searchResultBlocks += 1;
      const content = block.content;
      if (Array.isArray(content)) {
        for (const item of content) {
          if (item?.type !== "web_search_result") continue;
          const e = entry(item.url, item.title);
          if (e && !e.via.includes("search")) e.via.push("search");
        }
      } else {
        toolErrors.push({ tool: "web_search", errorCode: String(content?.error_code ?? content?.type ?? "unknown") });
      }
    } else if (block?.type === "web_fetch_tool_result") {
      const content = block.content;
      if (content?.type !== "web_fetch_result") {
        toolErrors.push({ tool: "web_fetch", errorCode: String(content?.error_code ?? content?.type ?? "unknown") });
        continue;
      }
      const doc = content.content;
      const e = entry(content.url, doc?.title);
      if (!e) continue;
      if (!e.via.includes("fetch")) e.via.push("fetch");
      e.fetched = true;
      const source = doc?.source;
      e.mediaType ??= typeof source?.media_type === "string" ? source.media_type : undefined;
      if (!e.quotable && source?.type === "text" && typeof source.data === "string") {
        // A text document is quotable; a PDF (base64) or any other source is "present, not quotable".
        e.quotable = true;
        e.fetchedText = source.data;
        e.mediaType = source.media_type ?? "text/plain";
      }
    }
  }
  return { sources: [...byUrl.values()], toolErrors, searchResultBlocks, codeResultBlocks };
}

/**
 * Research gather (P2-2, V1-8, V1-9): one strong-tier Messages call with web_search + web_fetch,
 * continued on `pause_turn` up to MAX_PAUSE_CONTINUATIONS times within the caller's `deadlineAt`.
 * Returns the blocks of EVERY turn and the server-extracted `sources`. 0 SDK retries (ENG-P2-9).
 * The reservation uses the V1-10 formula (fetch tokens, search allowance, continuations, search fee).
 * @param {{feature:string, userId:string|null, system:string, instructions:string, fields:object, deadlineAt:number, signal?:AbortSignal, subjectId?:string|null}} input
 * @returns {Promise<{text:string, blocks:Array<object>, turns:number, stopReason:string, sources:Array<object>, toolErrors:Array<object>, hiddenToolResults:boolean, usage:object, model:string, costMicros:number}>}
 * @throws {AiError} BUDGET (ai_budget_reached | ai_busy), REFUSAL, INFRASTRUCTURE (research_incomplete | ai_unavailable)
 */
export async function runResearch(input) {
  const { feature, userId = null, signal, subjectId = null } = input;
  const limits = researchLimits(feature);
  if (!Number.isFinite(input.deadlineAt)) throw new TypeError("runResearch needs deadlineAt (epoch ms)");
  const deadlineAt = Math.min(input.deadlineAt, Date.now() + RESEARCH_GATHER_MS);
  const fields = toolPromptFields(input.fields ?? {});
  const fence = fenceUntrusted([{ label: "request", text: JSON.stringify(fields, null, 2) }]);
  const system = `${input.system ?? ""}\n\n${fence.rule}`.trim();
  const firstMessage = { role: "user", content: `${input.instructions ?? ""}\n\n${fence.data}` };
  const tools = researchTools(feature);
  const model = modelFor("strong");
  const aiFeature = gatherFeature(feature);

  const reserve = await reserveBudget({
    userId, feature: aiFeature, model, subjectId,
    worstCaseMicros: researchWorstCaseMicros(model, {
      inputTokens: estimateInputTokens(system, [firstMessage], tools),
      maxSearches: limits.maxSearches, maxFetches: limits.maxFetches, maxContentTokens: Math.min(limits.maxContentTokens, MAX_CONTENT_TOKENS_CAP),
      maxTokens: limits.maxTokens, continuations: MAX_PAUSE_CONTINUATIONS, searchTokens: SEARCH_RESULT_TOKENS,
    }),
  });
  if (!reserve.ok) {
    recordBlocked({ userId, feature: aiFeature, model, detail: reserve.code, subjectId }).catch(() => {});
    throw new AiError("BUDGET", { code: reserve.code, retryAfter: reserve.retryAfter });
  }

  const started = Date.now();
  const usage = usageColumns(null);
  let servedModel = model;
  const settle = (outcome, detail) => settleQuietly(reserve.reservationId, {
    outcome, model: servedModel, ...usage, costMicros: costMicros(servedModel, usage), latencyMs: Date.now() - started, detail: detail ? redact(detail).slice(0, 500) : null,
  });

  try {
    let messages = [firstMessage];
    const blocks = [];
    const stopReasons = [];
    let response;
    for (let turn = 0; ; turn += 1) {
      const params = buildParams({ tier: "strong", model, system, messages, maxTokens: limits.maxTokens, effort: limits.effort, tools });
      if (mockEnabled()) {
        response = await mockResearchMessage({ messages, turn, signal });
      } else {
        const options = { signal: signalWithDeadline(signal, deadlineAt), maxRetries: 0, timeout: Math.max(1000, deadlineAt - Date.now()) };
        response = await sdk().beta.messages.create(params, options);
      }
      servedModel = response.model || model;
      const u = usageColumns(response.usage);
      for (const k of Object.keys(usage)) usage[k] += u[k];
      blocks.push(...(response.content ?? []));
      stopReasons.push(response.stop_reason);
      if (response.stop_reason !== "pause_turn") break;
      if (turn >= MAX_PAUSE_CONTINUATIONS) throw new AiError("INFRASTRUCTURE", { code: "research_incomplete", message: "research still paused after the continuation limit" });
      if (deadlineAt - Date.now() < MIN_CONTINUATION_MS) throw new AiError("INFRASTRUCTURE", { code: "research_incomplete", message: "no time left to continue paused research" });
      // pause_turn returns only the new blocks: resend this turn's content and the server resumes.
      messages = [...messages, { role: "assistant", content: response.content }];
    }

    if (response.stop_reason === "refusal") throw new AiError("REFUSAL", { message: "The model declined" });
    const text = textOf(blocks);
    const classified = classifyToolResults(blocks);
    if (!text.trim() && classified.sources.length === 0) throw new AiError("INFRASTRUCTURE", { message: "empty research response" });
    const hiddenToolResults = classified.codeResultBlocks > 0 || usage.webSearches > classified.searchResultBlocks;
    if (hiddenToolResults) {
      logger.critical("ai", "Research tool results may be hidden by dynamic filtering; switch GATHER_TOOL_VERSIONS to the basic pair (V1-8)", {
        feature: aiFeature, webSearches: usage.webSearches, searchResultBlocks: classified.searchResultBlocks, codeResultBlocks: classified.codeResultBlocks,
      });
    }
    await settle("ok", classified.toolErrors.length ? `tool errors: ${classified.toolErrors.map((e) => e.errorCode).join(",")}` : null);
    return {
      text, blocks, turns: stopReasons.length, stopReason: response.stop_reason,
      sources: classified.sources, toolErrors: classified.toolErrors, hiddenToolResults,
      usage, model: servedModel, costMicros: costMicros(servedModel, usage),
    };
  } catch (err) {
    const classified = classifySdkError(err);
    await settle(OUTCOME_FOR_KIND[classified.kind] ?? "infrastructure", classified.message);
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
