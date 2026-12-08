/**
 * Deterministic AI stand-in for development and E2E (pattern adapted from AhaReading
 * src/lib/ai/providers/mock.js on 2026-11-27; AHA rule 21). Gated twice: `mockEnabled()`
 * is false in production whatever AI_MOCK says, and `assertSafeConfig()` refuses to start
 * a production process with AI_MOCK set.
 *
 * Triggers anywhere in the system prompt or messages:
 *   __infra__   → INFRASTRUCTURE      __refuse__  → stop_reason "refusal"
 *   __garbage__ → text that isn't the requested JSON      __slow__ → 3 s delay (honours the signal)
 *   __newclaim__→ a story-polish draft that adds a claim (phase 4 fixture)
 * A schema module with `mockFrom(promptText)` supplies its own fixture (Story Bank v2: story-polish and
 * story-judge, see src/lib/stories/polish-mock.js).
 *
 * Research (phase 2, V1-13 = ENG-P2-18 ∪ SEC-P2-19): the first word matching /\bMock[A-Z][a-z]+\b/ in
 * the prompt picks `tests/fixtures/ai/research/<Word>.json` = {gatherBlocks, stopReasons?, extractJson}.
 * Fixtures are read with `fs` ONLY after `mockEnabled()` (never imported, so they never ship in a bundle),
 * and only for words matching ^Mock[A-Z][a-z]+$ (no path characters can reach the file name).
 * Mock gather usage reports `server_tool_use.web_search_requests`, so budget tests see a cost.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { localSwitchesAllowed } from "../env.js";
import { AiError } from "./errors.js";

export const MOCK_MODEL = "mock-1";

/** @returns {boolean} */
export function mockEnabled() {
  return localSwitchesAllowed() && process.env.AI_MOCK === "1";
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AiError("INFRASTRUCTURE", { message: "aborted" }));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new AiError("INFRASTRUCTURE", { message: "aborted" }));
    }, { once: true });
  });
}

function flatten(system, messages) {
  const parts = [typeof system === "string" ? system : JSON.stringify(system ?? "")];
  for (const m of messages ?? []) parts.push(typeof m.content === "string" ? m.content : JSON.stringify(m.content));
  return parts.join("\n");
}

function sampleFor(schema) {
  if (!schema || typeof schema !== "object") return null;
  if (schema.type === "object") {
    const out = {};
    for (const [k, v] of Object.entries(schema.properties ?? {})) out[k] = sampleFor(v);
    return out;
  }
  if (schema.type === "array") return [];
  if (schema.type === "number" || schema.type === "integer") return 1;
  if (schema.type === "boolean") return true;
  if (Array.isArray(schema.enum)) return schema.enum[0];
  return "mock";
}

/** Case words must match this exactly (SEC-P2-19). */
export const MOCK_CASE_PATTERN = /^Mock[A-Z][a-z]+$/;
const CASE_IN_TEXT = /\bMock[A-Z][a-z]+\b/;

/** @param {string} text @returns {string|null} the first mock case word in the text */
export function mockCaseIn(text) {
  const m = typeof text === "string" ? text.match(CASE_IN_TEXT) : null;
  return m && MOCK_CASE_PATTERN.test(m[0]) ? m[0] : null;
}

/** @returns {string} the research fixture directory (relative to the process's working directory) */
export function researchFixtureDir() {
  return path.join(process.cwd(), "tests", "fixtures", "ai", "research");
}

/**
 * Read a research fixture. Null unless the mock is enabled and the word is a valid case word.
 * @param {string} word
 * @returns {Promise<{gatherBlocks:Array<Array<object>>, stopReasons:string[], extractJson:Record<string, unknown>}|null>}
 */
export async function loadResearchFixture(word) {
  if (!mockEnabled()) return null; // checked before any fs access (SEC-P2-19)
  if (typeof word !== "string" || !MOCK_CASE_PATTERN.test(word)) return null;
  let raw;
  try {
    raw = await readFile(path.join(researchFixtureDir(), `${word}.json`), "utf8");
  } catch {
    return null;
  }
  const fixture = JSON.parse(raw);
  const blocks = Array.isArray(fixture.gatherBlocks) ? fixture.gatherBlocks : [];
  const turns = blocks.length && Array.isArray(blocks[0]) ? blocks : [blocks];
  const stopReasons = Array.isArray(fixture.stopReasons) && fixture.stopReasons.length ? fixture.stopReasons : turns.map((_, i) => (i === turns.length - 1 ? "end_turn" : "pause_turn"));
  return { gatherBlocks: turns, stopReasons, extractJson: fixture.extractJson ?? {} };
}

function researchFeatureOf(feature) {
  return typeof feature === "string" ? feature.replace(/\.(gather|extract)$/, "") : "";
}

/**
 * A fake research (gather) turn from the case fixture.
 * @param {{messages:Array<{content:unknown}>, turn:number, signal?:AbortSignal}} params
 * @returns {Promise<{stop_reason:string, model:string, content:Array<object>, usage:object}>}
 */
export async function mockResearchMessage({ messages, turn, signal }) {
  if (!mockEnabled()) throw new AiError("INFRASTRUCTURE", { message: "mock provider disabled" });
  const all = flatten("", messages);
  if (all.includes("__slow__")) await sleep(3000, signal);
  if (all.includes("__infra__")) throw new AiError("INFRASTRUCTURE", { message: "simulated outage" });
  const usage = (content) => ({
    input_tokens: 30, output_tokens: 12, cache_read_input_tokens: 0, cache_creation_input_tokens: 0,
    server_tool_use: { web_search_requests: Math.max(1, content.filter((b) => b?.type === "server_tool_use" && b.name === "web_search").length), web_fetch_requests: content.filter((b) => b?.type === "server_tool_use" && b.name === "web_fetch").length },
  });
  if (all.includes("__refuse__")) return { stop_reason: "refusal", model: MOCK_MODEL, content: [], usage: usage([]) };
  const fixture = await loadResearchFixture(mockCaseIn(flatten("", messages.slice(0, 1))));
  if (!fixture) {
    const content = [{ type: "text", text: "No results." }];
    return { stop_reason: "end_turn", model: MOCK_MODEL, content, usage: usage(content) };
  }
  const index = Math.min(turn, fixture.gatherBlocks.length - 1);
  const content = turn < fixture.gatherBlocks.length ? fixture.gatherBlocks[index] : [];
  const stop = fixture.stopReasons[Math.min(turn, fixture.stopReasons.length - 1)] ?? "end_turn";
  return { stop_reason: stop, model: MOCK_MODEL, content, usage: usage(content) };
}

/**
 * A fake Messages API response with the same shape the client reads.
 * @param {{system?:unknown, messages?:Array<{content:unknown}>, outputSchema?:object, signal?:AbortSignal, feature?:string}} params
 *   `outputSchema` is a schema module (its `mock` is the default reply) or a raw JSON schema.
 * @returns {Promise<{stop_reason:string, model:string, content:Array<object>, usage:object}>}
 */
export async function mockMessage({ system, messages, outputSchema, signal, feature }) {
  if (!mockEnabled()) throw new AiError("INFRASTRUCTURE", { message: "mock provider disabled" });
  const all = flatten(system, messages);
  const usage = { input_tokens: 30, output_tokens: 12, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  if (all.includes("__slow__")) await sleep(3000, signal);
  if (all.includes("__infra__")) throw new AiError("INFRASTRUCTURE", { message: "simulated outage" });
  if (all.includes("__refuse__")) return { stop_reason: "refusal", model: MOCK_MODEL, content: [], usage };
  if (all.includes("__garbage__")) return { stop_reason: "end_turn", model: MOCK_MODEL, content: [{ type: "text", text: "As an AI language model I cannot help" }], usage };
  // Story Bank v2 (2026-12-08): a schema module may carry a deterministic fixture `mockFrom(promptText)`
  // returning a value or "refusal" (story-polish, story-judge). The global triggers above still win.
  if (typeof outputSchema?.mockFrom === "function") {
    const value = outputSchema.mockFrom(all);
    if (value === "refusal") return { stop_reason: "refusal", model: MOCK_MODEL, content: [], usage };
    return { stop_reason: "end_turn", model: MOCK_MODEL, content: [{ type: "text", text: JSON.stringify(value) }], usage };
  }
  if (all.includes("__newclaim__")) {
    const text = JSON.stringify({ text: "I led a team of 40 engineers.", changes: [], newClaims: ["led a team of 40 engineers"] });
    return { stop_reason: "end_turn", model: MOCK_MODEL, content: [{ type: "text", text }], usage };
  }
  if (outputSchema) {
    const fixture = await loadResearchFixture(mockCaseIn(flatten("", messages)));
    const fromCase = fixture?.extractJson?.[researchFeatureOf(feature)];
    const isModule = Boolean(outputSchema.jsonSchema && typeof outputSchema.validate === "function");
    const value = fromCase !== undefined ? fromCase : isModule ? outputSchema.mock : sampleFor(outputSchema);
    return { stop_reason: "end_turn", model: MOCK_MODEL, content: [{ type: "text", text: JSON.stringify(value) }], usage };
  }
  const text = "Mock answer: this is deterministic test text.";
  return { stop_reason: "end_turn", model: MOCK_MODEL, content: [{ type: "text", text }], usage };
}
