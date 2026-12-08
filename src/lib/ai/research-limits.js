/**
 * Per-feature limits for AI research and the other phase-2 AI calls (V1-10, SEC-P2-6, ENG-P2-8).
 * Kept here, not in `timeouts.js` or the catalog (both frozen for builders). Time budgets come from
 * `timeouts.js` (RESEARCH_GATHER_MS 110 s, RESEARCH_EXTRACT_MS 45 s).
 *
 * Server tool versions verified 2026-12-03 against @anthropic-ai/sdk 1.14.0 types
 * (`BetaWebSearchTool20260209`, `BetaWebFetchTool20260209`) and the Claude API docs:
 * - `web_search_20260209` / `web_fetch_20260209` have built-in dynamic filtering. Never also declare a
 *   `code_execution` tool (a second execution environment confuses the model).
 * - `web_fetch` can only fetch URLs already present in the conversation.
 * - `max_content_tokens` is approximate and does NOT apply to binary content such as PDFs.
 * - Search results carry `encrypted_content`, never plain text: evidence comes only from fetches.
 * NOT verified live (no API key on build day): whether dynamic filtering keeps every
 * `web_search_tool_result` / `web_fetch_tool_result` block in `response.content` (V1-8). `runResearch`
 * detects hidden results at run time (`hiddenToolResults`, logged critical). If the first owner-approved
 * eval run shows it, switch GATHER_TOOL_VERSIONS to the basic pair below: that is the one-line change.
 */
export const GATHER_TOOL_VERSIONS = Object.freeze({ search: "web_search_20260209", fetch: "web_fetch_20260209" });
/** The fallback pair without dynamic filtering (V1-8). */
export const BASIC_TOOL_VERSIONS = Object.freeze({ search: "web_search_20250305", fetch: "web_fetch_20250910" });

/** Never searched (CLAUDE.md: never scrape LinkedIn, Indeed or Glassdoor). */
export const BLOCKED_SEARCH_DOMAINS = Object.freeze(["linkedin.com", "indeed.com", "glassdoor.com"]);

/** `pause_turn` continuations after the first call (ENG-P2-7). */
export const MAX_PAUSE_CONTINUATIONS = 3;
/** Don't start a continuation with less time than this left before `deadlineAt`. */
export const MIN_CONTINUATION_MS = 10_000;
/** Tokens a search result list adds to the context (V1-10 formula: maxSearches × 3,000). */
export const SEARCH_RESULT_TOKENS = 3000;
/** Upper bound on `max_content_tokens` (SEC-P2-6). */
export const MAX_CONTENT_TOKENS_CAP = 20_000;
/** Prompt allowance used before the real prompt is known (enqueue-time budget checks). */
export const RESEARCH_PROMPT_TOKENS_ESTIMATE = 4000;

/** Research features (one gather + one extract each). */
export const RESEARCH_FEATURES = Object.freeze(["company.search", "company.facts", "source.relink"]);

/**
 * Gather limits per research feature. `maxSearches`/`maxFetches` become each tool's `max_uses`.
 * @type {Readonly<Record<string, {maxSearches:number, maxFetches:number, maxContentTokens:number, maxTokens:number, effort:string}>>}
 */
// Sized so one gather + one extract reserves ≤ $1.40 on Opus 5.5 ($4/$20): a default $2 user can start a
// research item, and gets the unused reservation back when it settles. Bigger limits would make the V1-10
// worst case exceed the $2 default budget, so no regular user could ever research (tested in ai-research.test.js).
export const RESEARCH_LIMITS = Object.freeze({
  "company.search": Object.freeze({ maxSearches: 4, maxFetches: 3, maxContentTokens: 8000, maxTokens: 4000, effort: "medium" }),
  "company.facts": Object.freeze({ maxSearches: 4, maxFetches: 3, maxContentTokens: 8000, maxTokens: 4000, effort: "medium" }),
  "source.relink": Object.freeze({ maxSearches: 3, maxFetches: 2, maxContentTokens: 8000, maxTokens: 4000, effort: "medium" }),
});

/** Extract step (V1-11): strong tier, effort low, its own reservation, one repair retry. */
export const EXTRACT_LIMITS = Object.freeze({ tier: "strong", effort: "low", maxTokens: 4000 });
/** Structured-output repair calls after an invalid reply (P2-2: one). */
export const REPAIR_RETRIES = 1;

/** `ai_busy` is retryable for research and F6 items (V1-10): back off 30 s, at most 3 attempts. */
export const AI_BUSY_BACKOFF_MS = 30_000;
export const AI_BUSY_MAX_ATTEMPTS = 3;
/** Background calls (userId null) in flight at once, under the same advisory lock (V1-10). */
export const BACKGROUND_MAX_IN_FLIGHT = 2;

/** `AiCall.feature` strings. Use these exact values: admin spend and the generic sub-ceiling key on them. */
export const AI_FEATURES = Object.freeze({
  searchGather: "company.search.gather",
  searchExtract: "company.search.extract",
  factsGather: "company.facts.gather",
  factsExtract: "company.facts.extract",
  relinkGather: "source.relink.gather",
  relinkExtract: "source.relink.extract",
  genericExtract: "source.generic",
  matchAi: "match.ai",
});

/** @param {string} feature a research feature @returns {string} its AiCall feature for gather */
export function gatherFeature(feature) {
  return `${feature}.gather`;
}
/** @param {string} feature a research feature @returns {string} its AiCall feature for extract */
export function extractFeature(feature) {
  return `${feature}.extract`;
}

/**
 * @param {string} feature
 * @returns {{maxSearches:number, maxFetches:number, maxContentTokens:number, maxTokens:number, effort:string}}
 * @throws {TypeError} for an unknown research feature
 */
export function researchLimits(feature) {
  const limits = RESEARCH_LIMITS[feature];
  if (!limits) throw new TypeError(`unknown research feature: ${feature}`);
  return limits;
}
