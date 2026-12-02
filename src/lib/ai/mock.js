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
 */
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

/**
 * A fake Messages API response with the same shape the client reads.
 * @param {{system?:unknown, messages?:Array<{content:unknown}>, outputSchema?:object, signal?:AbortSignal}} params
 * @returns {Promise<{stop_reason:string, model:string, content:Array<object>, usage:object}>}
 */
export async function mockMessage({ system, messages, outputSchema, signal }) {
  if (!mockEnabled()) throw new AiError("INFRASTRUCTURE", { message: "mock provider disabled" });
  const all = flatten(system, messages);
  const usage = { input_tokens: 30, output_tokens: 12, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  if (all.includes("__slow__")) await sleep(3000, signal);
  if (all.includes("__infra__")) throw new AiError("INFRASTRUCTURE", { message: "simulated outage" });
  if (all.includes("__refuse__")) return { stop_reason: "refusal", model: MOCK_MODEL, content: [], usage };
  if (all.includes("__garbage__")) return { stop_reason: "end_turn", model: MOCK_MODEL, content: [{ type: "text", text: "As an AI language model I cannot help" }], usage };
  if (all.includes("__newclaim__")) {
    const text = JSON.stringify({ text: "I led a team of 40 engineers.", changes: [], newClaims: ["led a team of 40 engineers"] });
    return { stop_reason: "end_turn", model: MOCK_MODEL, content: [{ type: "text", text }], usage };
  }
  const text = outputSchema ? JSON.stringify(sampleFor(outputSchema)) : "Mock answer: this is deterministic test text.";
  return { stop_reason: "end_turn", model: MOCK_MODEL, content: [{ type: "text", text }], usage };
}
