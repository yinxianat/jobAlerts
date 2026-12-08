/**
 * The research entry point for wave 2 (P2-2, V1-8..V1-11). Gather and extract stay split (V1-11):
 * - `runResearch` (client.js) is the gather: web_search + web_fetch, every turn's blocks, server-side sources.
 * - `runExtract` is the extract: strong tier, effort "low", structured output, its own reservation and a
 *   45 s budget (RESEARCH_EXTRACT_MS), one repair retry. It receives fetched documents as text inside
 *   data fences, never raw tool blocks (SEC-P2-12).
 * - `researchReservation` / `checkResearchBudget` size and check one gather + one extract, for the
 *   enqueue-time and run-time budget gates (V1-20, SEC-P2-22).
 */
import { checkBudget } from "./budget.js";
import { modelFor, runResearch, runText } from "./client.js";
import { researchWorstCaseMicros, worstCaseMicros } from "./pricing.js";
import {
  EXTRACT_LIMITS, MAX_CONTENT_TOKENS_CAP, MAX_PAUSE_CONTINUATIONS, REPAIR_RETRIES, RESEARCH_FEATURES, RESEARCH_PROMPT_TOKENS_ESTIMATE,
  SEARCH_RESULT_TOKENS, extractFeature, researchLimits,
} from "./research-limits.js";
import { fenceUntrusted, toolPromptFields } from "./untrusted.js";
import { RESEARCH_EXTRACT_MS } from "../timeouts.js";

export { runResearch, RESEARCH_FEATURES };

const CENT_MICROS = 10_000;

function promptTokens({ system, instructions, fields } = {}) {
  const chars = String(system ?? "").length + String(instructions ?? "").length + (fields ? JSON.stringify(fields).length : 0);
  return Math.max(RESEARCH_PROMPT_TOKENS_ESTIMATE, Math.ceil(chars / 3) + 500);
}

/**
 * Worst-case cost of one gather plus one extract for a research feature (V1-10).
 * @param {string} feature "company.search" | "company.facts" | "source.relink"
 * @param {{system?:string, instructions?:string, fields?:object}} [prompt]
 * @returns {{gatherMicros:number, extractMicros:number, totalMicros:number}}
 */
export function researchReservation(feature, prompt = {}) {
  const limits = researchLimits(feature);
  const model = modelFor("strong");
  const contentTokens = Math.min(limits.maxContentTokens, MAX_CONTENT_TOKENS_CAP);
  const base = promptTokens(prompt);
  const gatherMicros = researchWorstCaseMicros(model, {
    inputTokens: base, maxSearches: limits.maxSearches, maxFetches: limits.maxFetches, maxContentTokens: contentTokens,
    maxTokens: limits.maxTokens, continuations: MAX_PAUSE_CONTINUATIONS, searchTokens: SEARCH_RESULT_TOKENS,
  });
  // Extract reads at most every fetched document once, plus the prompt; sized for the repair call too.
  const extractMicros = (1 + REPAIR_RETRIES) * worstCaseMicros(model, { inputTokens: base + limits.maxFetches * contentTokens, maxTokens: EXTRACT_LIMITS.maxTokens });
  return { gatherMicros, extractMicros, totalMicros: gatherMicros + extractMicros };
}

/**
 * Can this caller afford one gather + one extract right now? Read-only (the reservation itself is taken
 * inside runResearch / runExtract). Use at enqueue and again at run.
 * @param {string|null} userId
 * @param {string} feature
 * @returns {Promise<{allowed:boolean, remainingCents:number, neededCents:number, retryAfter?:number}>}
 */
export async function checkResearchBudget(userId, feature) {
  const { totalMicros } = researchReservation(feature);
  const result = await checkBudget(userId, { costMicros: totalMicros });
  return { ...result, neededCents: Math.ceil(totalMicros / CENT_MICROS) };
}

/**
 * Research extract (V1-11).
 * @param {{feature:string, userId:string|null, schema:object, system:string, instructions:string,
 *   documents?:Array<{label:string, text:string}>, fields?:object, deadlineAt?:number, signal?:AbortSignal, subjectId?:string|null}} input
 * @returns {Promise<{json:unknown, text:string, usage:object, model:string, costMicros:number, repaired:boolean}>}
 * @throws {AiError} BUDGET, REFUSAL, INFRASTRUCTURE, INVALID_OUTPUT (after the repair retry)
 */
export async function runExtract(input) {
  const { feature, userId = null, schema, signal, subjectId = null } = input;
  researchLimits(feature); // throws on an unknown feature
  if (!schema?.jsonSchema || typeof schema.validate !== "function") throw new TypeError("runExtract needs a schema module from #lib/ai/schemas");
  const deadlineAt = Math.min(input.deadlineAt ?? Infinity, Date.now() + RESEARCH_EXTRACT_MS);
  // The request fields go first so the mock's case word comes from them, not from page text.
  const items = [];
  if (input.fields) items.push({ label: "request", text: JSON.stringify(toolPromptFields(input.fields), null, 2) });
  for (const doc of input.documents ?? []) items.push({ label: doc.label, text: doc.text });
  const fence = fenceUntrusted(items);
  const out = await runText({
    tier: EXTRACT_LIMITS.tier,
    effort: EXTRACT_LIMITS.effort,
    maxTokens: EXTRACT_LIMITS.maxTokens,
    feature: extractFeature(feature),
    mockFeature: feature,
    userId,
    subjectId,
    system: `${input.system ?? ""}\n\n${fence.rule}`.trim(),
    messages: [{ role: "user", content: `${input.instructions ?? ""}\n\n${fence.data}` }],
    outputSchema: schema,
    deadlineAt,
    signal,
  });
  return { json: out.json, text: out.text, usage: out.usage, model: out.model, costMicros: out.costMicros, repaired: out.repaired };
}
