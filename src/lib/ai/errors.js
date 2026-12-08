/**
 * AI failure kinds with opposite handling (pattern adapted from AhaReading
 * src/lib/ai/errors.js on 2026-11-27; Leeway rule 19):
 *   INFRASTRUCTURE — timeout, network, rate limit, 5xx, empty reply: retryable later.
 *   REFUSAL        — the model declined: stop, never shop for a yes.
 *   INVALID_OUTPUT — the answer failed our schema checks.
 *   BUDGET         — our own spend ceiling (code ai_budget_reached) or one call already in flight (ai_busy).
 * `retryable` (phase 2, V1-10): INFRASTRUCTURE and BUDGET/ai_busy may be retried later; a refusal,
 * invalid output or ai_budget_reached may not (the budget case degrades quietly instead).
 */
export const AiErrorKind = Object.freeze({
  INFRASTRUCTURE: "INFRASTRUCTURE",
  REFUSAL: "REFUSAL",
  INVALID_OUTPUT: "INVALID_OUTPUT",
  BUDGET: "BUDGET",
});

const CODE_FOR_KIND = { INFRASTRUCTURE: "ai_unavailable", REFUSAL: "ai_refused", INVALID_OUTPUT: "invalid_output", BUDGET: "ai_budget_reached" };

export class AiError extends Error {
  /**
   * @param {keyof typeof AiErrorKind} kind
   * @param {{code?:string, message?:string, retryAfter?:number, cause?:unknown}} [options]
   */
  constructor(kind, { code, message, retryAfter, cause } = {}) {
    super(message ?? kind);
    this.name = "AiError";
    this.kind = kind;
    this.code = code ?? CODE_FOR_KIND[kind];
    this.retryAfter = retryAfter;
    this.cause = cause;
  }

  /** @returns {boolean} whether trying again later can succeed */
  get retryable() {
    return this.kind === "INFRASTRUCTURE" || (this.kind === "BUDGET" && this.code === "ai_busy");
  }
}

/** Outcome strings stored in AiCall.outcome. */
export const OUTCOME_FOR_KIND = Object.freeze({ INFRASTRUCTURE: "infrastructure", REFUSAL: "refusal", INVALID_OUTPUT: "invalid_output", BUDGET: "budget_blocked" });
