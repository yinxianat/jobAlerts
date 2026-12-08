/**
 * AI cost from real usage fields (plan §13.7). Adapted from AhaReading
 * src/lib/ai/pricing.js on 2026-11-27, without its assumed output share (AHA ENG-9):
 * every component is priced from what the API reported.
 *
 * Rates are USD per 1M tokens (verified 2026-11-27 against the Claude API model table:
 * Opus 5.5 $4/$20, cache read $0.20; Haiku 5.5 $0.10/$0.50). Cache writes use the
 * standard 1.25× input multiplier (5-minute TTL); web search is $10 per 1,000 searches.
 * AI_PRICE_OVERRIDES replaces any entry: {"model":{"input":4,"output":20,"cacheRead":0.2,"cacheWrite":5}}.
 */
export const RATES_VERIFIED_ON = "2026-11-27";

const DEFAULT_RATES = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "mock-1": { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
// Unknown models still cost something rather than silently nothing.
const FALLBACK_RATE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };
export const WEB_SEARCH_MICROS = 10_000;

function overrides() {
  const raw = process.env.AI_PRICE_OVERRIDES;
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * @param {string|null|undefined} model
 * @returns {{input:number, output:number, cacheRead:number, cacheWrite:number, known:boolean}}
 */
export function rateFor(model) {
  const custom = model ? overrides()[model] : null;
  if (custom && typeof custom.input === "number" && typeof custom.output === "number") {
    return { cacheRead: custom.input * 0.1, cacheWrite: custom.input * 1.25, ...custom, known: true };
  }
  if (model && DEFAULT_RATES[model]) return { ...DEFAULT_RATES[model], known: true };
  const prefix = model ? Object.keys(DEFAULT_RATES).find((k) => model.startsWith(k)) : null;
  if (prefix) return { ...DEFAULT_RATES[prefix], known: true };
  return { ...FALLBACK_RATE, known: false };
}

/**
 * Cost of one call in micro-USD (USD × 1e6). A rate in USD per 1M tokens is exactly
 * micro-USD per token.
 * @param {string} model
 * @param {{inputTokens?:number, outputTokens?:number, cacheReadTokens?:number, cacheWriteTokens?:number, webSearches?:number}} usage
 * @returns {number} integer micro-USD
 */
export function costMicros(model, usage = {}) {
  const r = rateFor(model);
  const n = (v) => Math.max(0, Number(v) || 0);
  return Math.round(
    n(usage.inputTokens) * r.input + n(usage.outputTokens) * r.output +
    n(usage.cacheReadTokens) * r.cacheRead + n(usage.cacheWriteTokens) * r.cacheWrite +
    n(usage.webSearches) * WEB_SEARCH_MICROS
  );
}

/**
 * Worst-case cost reserved before a call (Brief v1 change 35): all input uncached plus
 * every output token.
 * @param {string} model
 * @param {{inputTokens:number, maxTokens:number}} estimate
 * @returns {number} micro-USD
 */
export function worstCaseMicros(model, { inputTokens, maxTokens }) {
  return costMicros(model, { inputTokens, outputTokens: maxTokens });
}

/**
 * Worst-case cost of one research gather (V1-10 = SEC-P2-6 = ENG-P2-8):
 *   (inputTokens + maxFetches × maxContentTokens + maxSearches × searchTokens) × input price × (1 + continuations)
 * + maxTokens × output price × (1 + continuations)
 * + maxSearches × WEB_SEARCH_MICROS.
 * Fetched pages and search results are re-read as input on every server iteration and every continuation
 * resends the whole conversation, hence the multiplier. `max_content_tokens` does not bound PDFs, so a
 * PDF-heavy gather can still exceed this (recorded as a residual risk in the Platform report).
 * @param {string} model
 * @param {{inputTokens:number, maxSearches:number, maxFetches:number, maxContentTokens:number, maxTokens:number, continuations:number, searchTokens?:number}} limits
 * @returns {number} micro-USD
 */
export function researchWorstCaseMicros(model, { inputTokens, maxSearches, maxFetches, maxContentTokens, maxTokens, continuations, searchTokens = 3000 }) {
  const r = rateFor(model);
  const turns = 1 + Math.max(0, continuations);
  const input = (inputTokens + maxFetches * maxContentTokens + maxSearches * searchTokens) * turns;
  return Math.ceil(input * r.input + maxTokens * turns * r.output + maxSearches * WEB_SEARCH_MICROS);
}

/**
 * Map an SDK usage object to AiCall columns.
 * @param {object|null|undefined} usage the API's `usage`
 * @returns {{inputTokens:number, outputTokens:number, cacheReadTokens:number, cacheWriteTokens:number, webSearches:number}}
 */
export function usageColumns(usage) {
  return {
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
    webSearches: usage?.server_tool_use?.web_search_requests ?? 0,
  };
}
