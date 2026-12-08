/**
 * The source failure and suspicion catalogue (plan §10.4 as amended by Brief v1 changes 5,
 * 13 and 23): one structure holding each code's source status, user copy, admin hint,
 * retryable flag and phase-1 actions. Adapters throw `SourceError` with one of these codes;
 * `tests/source-errors.test.js` asserts every code an adapter can throw is listed here.
 * Pure, no imports, so client code can read the copy and actions too.
 *
 * `status` is the CompanySource status the code sets; `null` means "unchanged until
 * `escalateAfter` consecutive daily failures, then NEEDS_ATTENTION" (plan §10.4 row 6).
 * User copy may contain `{company}`, `{host}`, `{from}`, `{to}`, `{id}`, `{platform}` (the same
 * names the client copy in src/lib/client/errors.js uses).
 */

/**
 * Phase-1 actions (ENG-13). The UI maps each to a button; the server enforces them.
 * - retry: POST /api/sources/:id/retry
 * - accept_drop: POST /api/sources/:id/accept-drop ("Hide these for me"; admins: re-check skipping the drop rule)
 * - replace_url: POST /api/sources/:id/replace with a new probe
 * - pause_for_me / remove_for_me: PATCH / DELETE /api/sources/:id/watch
 * - dismiss_today: hides the flag until the next run (FlagDismissal)
 * - add_anyway: probe only, adds a board that returned no roles
 */
export const SOURCE_ACTIONS = Object.freeze(["retry", "accept_drop", "replace_url", "pause_for_me", "remove_for_me", "dismiss_today", "add_anyway"]);

const c = (status, httpStatus, userMessage, adminHint, retryable, actions, extra = {}) =>
  Object.freeze({ status, httpStatus, userMessage, adminHint, retryable, actions: Object.freeze(actions), ...extra });

/** @type {Readonly<Record<string, {status:string|null, httpStatus:number, userMessage:string, adminHint:string, retryable:boolean, actions:readonly string[], escalateAfter?:number, probeOnly?:boolean, critical?:boolean}>>} */
export const SOURCE_ERRORS = Object.freeze({
  not_found: c("BROKEN", 404, "Link broken: this hiring page no longer exists.",
    "The platform answered 404/410 for the board. The company may have renamed or closed it; ask the user for the new link.",
    false, ["replace_url", "remove_for_me", "dismiss_today"]),
  redirected_away: c("OUTDATED", 409, "This page now redirects to {host}.",
    "The board URL redirects off the platform (often to the company homepage). The board is probably gone.",
    false, ["replace_url", "remove_for_me", "dismiss_today"]),
  platform_changed: c("PLATFORM_CHANGED", 409, "{company} moved from {from} to {to}.",
    "Re-probing the board URL detected a different platform. Replace the source with the new board.",
    false, ["replace_url", "remove_for_me", "dismiss_today"]),
  blocked: c("BLOCKED", 403, "The site blocked our check.",
    "401/403 or a captcha page. We retry tomorrow automatically.",
    false, ["retry", "replace_url", "dismiss_today"]),
  needs_browser: c("NEEDS_BROWSER", 422, "This page needs a browser to read. We can't check it yet.",
    "The page is a JavaScript shell with no job content. Look for the platform board behind it.",
    false, ["replace_url", "pause_for_me", "remove_for_me"]),
  timeout: c(null, 504, "Couldn't check today; will retry.",
    "Our fetch deadline passed (DNS included). Transient unless it repeats for 3 days.",
    true, ["retry", "dismiss_today"], { escalateAfter: 3 }),
  network: c(null, 502, "Couldn't check today; will retry.",
    "DNS failure, connection refused or reset. Transient unless it repeats for 3 days.",
    true, ["retry", "dismiss_today"], { escalateAfter: 3 }),
  server_error: c(null, 502, "Couldn't check today; will retry.",
    "The platform answered 5xx. Transient unless it repeats for 3 days.",
    true, ["retry", "dismiss_today"], { escalateAfter: 3 }),
  rate_limited: c(null, 429, "Couldn't check today; will retry.",
    "The platform answered 429. Our per-host gap may be too short for this host.",
    true, ["retry", "dismiss_today"], { escalateAfter: 3 }),
  suspicious_drop: c("NEEDS_ATTENTION", 200, "{company} went from {from} roles to {to} overnight. That's unusual, so we didn't mark anything closed.",
    "OK response, but the count fell to 0 or by 80% or more. Postings were left open. An admin accept re-checks and closes them; 3 identical daily drops are accepted automatically.",
    false, ["accept_drop", "retry", "replace_url", "dismiss_today"]),
  parse_error: c("NEEDS_ATTENTION", 502, "We couldn't read this page's format.",
    "The response did not match the adapter's expected shape. The adapter may need updating; check the fixture against a live response.",
    true, ["retry", "dismiss_today"], { critical: true }),
  too_large: c("NEEDS_ATTENTION", 413, "This hiring page is too large for us to read.",
    "The response exceeded the size cap (16 MB JSON, 2 MB HTML).",
    false, ["dismiss_today", "remove_for_me"]),
  url_blocked: c("BLOCKED", 400, "That address can't be checked. Use a public https:// link.",
    "The SSRF guard refused the URL (private address, port, scheme or credentials).",
    false, ["replace_url", "remove_for_me"]),
  not_configured: c("NEEDS_ATTENTION", 503, "We can't check this hiring page right now. The administrator has been told.",
    "USAJOBS_API_KEY or USAJOBS_USER_AGENT_EMAIL is not set on this deployment (or the key was refused).",
    false, ["dismiss_today"], { critical: true }),
  ai_unavailable: c(null, 503, "We couldn't read this page today. We'll try again tomorrow.",
    "A generic careers page needed AI extraction and the AI was unavailable or over budget (V1-24). The check is FAILED, never OK.",
    true, ["retry", "dismiss_today"]),
  incomplete_check: c(null, 200, "We could only read part of this page today.",
    "The adapter stopped before the end of the board (page budget or the item's deadline), so the result was complete:false. Nothing was closed. Repeats on very large boards.",
    false, ["retry", "dismiss_today"]),
  not_a_job_board: c(null, 422, "We couldn't find job listings on that page. Try the page that lists open roles (often /careers or /jobs).",
    "No supported platform was detected in the URL or the page.",
    false, [], { probeOnly: true }),
  not_found_or_empty: c(null, 404, 'We found no open roles for "{id}". Check the company name in the link.',
    "SmartRecruiters answers 200 with an empty list for an unknown company, so a typo and an empty board look the same (ENG-10).",
    false, ["add_anyway"], { probeOnly: true }),
  unsupported_platform: c(null, 422, "This page uses {platform}, which CareerPlans can't read yet.",
    "Detected a platform CareerPlans doesn't read yet (Workday: it blocks automated access, ENG-P2-10). Suggest the company's other careers page.",
    false, [], { probeOnly: true }),
});

/** @type {readonly string[]} */
export const SOURCE_ERROR_CODES = Object.freeze(Object.keys(SOURCE_ERRORS));

/** Error thrown by adapters, the fetcher and the probe. Classified where the shape is known (Leeway rule 20). */
export class SourceError extends Error {
  /**
   * @param {string} code a key of SOURCE_ERRORS
   * @param {{httpStatus?:number, detail?:string, retryable?:boolean, retryAfter?:number, vars?:object}} [options]
   */
  constructor(code, { httpStatus, detail, retryable, retryAfter, vars } = {}) {
    const entry = SOURCE_ERRORS[code];
    super(entry ? entry.userMessage : code);
    this.name = "SourceError";
    this.code = entry ? code : "parse_error";
    this.httpStatus = httpStatus;
    this.retryable = retryable ?? entry?.retryable ?? false;
    this.detail = detail;
    this.retryAfter = retryAfter;
    this.vars = vars;
  }
}

/**
 * User copy for a code with its variables filled in. Unknown variables become "this company"
 * style fallbacks so a template never leaks braces.
 * @param {string} code
 * @param {Record<string, string|number|null|undefined>} [vars]
 * @returns {string}
 */
export function sourceErrorMessage(code, vars = {}) {
  const entry = SOURCE_ERRORS[code] ?? SOURCE_ERRORS.parse_error;
  if (code === "suspicious_drop" && (vars.from === undefined || vars.from === null || vars.to === undefined || vars.to === null)) {
    return `${vars.company || "This company"}'s role count dropped sharply overnight. That's unusual, so we didn't mark anything closed.`;
  }
  const fallbacks = { company: "This company", host: "another site", from: "one platform", to: "another", id: "this company", platform: "a platform" };
  return entry.userMessage.replace(/\{(\w+)\}/g, (_, k) => {
    const v = vars[k];
    return v === null || v === undefined || v === "" ? fallbacks[k] ?? "" : String(v);
  });
}

/**
 * Actions to offer for a code. `accept_drop` is offered to everyone (non-admins get
 * "Hide these for me"); `add_anyway` only in the probe.
 * @param {string} code
 * @returns {string[]}
 */
export function sourceErrorActions(code) {
  return [...(SOURCE_ERRORS[code]?.actions ?? ["retry", "dismiss_today"])];
}

/**
 * Status a source should get after a FAILED check with this code.
 * @param {string} code
 * @param {{currentStatus:string, consecutiveFailures:number}} state after incrementing
 * @returns {string} SourceStatus
 */
export function statusForFailure(code, { currentStatus, consecutiveFailures }) {
  const entry = SOURCE_ERRORS[code] ?? SOURCE_ERRORS.parse_error;
  if (entry.status) return entry.status;
  if (consecutiveFailures >= (entry.escalateAfter ?? 3)) return "NEEDS_ATTENTION";
  return currentStatus === "INACTIVE" ? "PENDING" : currentStatus;
}
