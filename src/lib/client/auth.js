/**
 * Request bodies the auth pages send, kept pure so a unit test can check
 * the exact body (Brief v1 change 8, AHA rule 14).
 */

/** Purposes /api/auth/verify accepts (Brief v1 change 8). */
export const VERIFY_PURPOSES = ["VERIFY_EMAIL", "INVITE"];

/**
 * The purpose from the email link's `&purpose=`. A link without one is a
 * plain sign-up verification; RESET_PASSWORD links belong to /reset.
 * @param {unknown} value
 * @returns {"VERIFY_EMAIL"|"INVITE"|"RESET_PASSWORD"}
 */
export function purposeFromUrl(value) {
  const v = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (v === "INVITE" || v === "RESET_PASSWORD") return v;
  return "VERIFY_EMAIL";
}

/**
 * POST /api/auth/verify body: `{purpose, token}` or `{purpose, email, code}`.
 * @param {{purpose:string, token?:string|null, email?:string|null, code?:string|null}} input
 * @returns {{purpose:string, token:string}|{purpose:string, email:string, code:string}}
 */
export function verifyRequestBody({ purpose, token, email, code }) {
  const p = VERIFY_PURPOSES.includes(purpose) ? purpose : "VERIFY_EMAIL";
  if (token) return { purpose: p, token: String(token) };
  return { purpose: p, email: String(email || "").trim(), code: String(code || "").replace(/\D/g, "") };
}

/**
 * POST /api/auth/reset body. Only RESET_PASSWORD is accepted there.
 * @param {{token?:string|null, email?:string|null, code?:string|null, password:string}} input
 */
export function resetRequestBody({ token, email, code, password }) {
  if (token) return { purpose: "RESET_PASSWORD", token: String(token), password };
  return { purpose: "RESET_PASSWORD", email: String(email || "").trim(), code: String(code || "").replace(/\D/g, ""), password };
}

/** Purposes /api/auth/resend accepts (orchestrator decision on FE-6: INVITE included). */
export const RESEND_PURPOSES = ["VERIFY_EMAIL", "INVITE", "RESET_PASSWORD"];

/**
 * POST /api/auth/resend body; an invite code is re-sent as an INVITE.
 * @param {{email:string, purpose:string}} input
 */
export function resendRequestBody({ email, purpose }) {
  return { email: String(email || "").trim(), purpose: RESEND_PURPOSES.includes(purpose) ? purpose : "VERIFY_EMAIL" };
}

/**
 * Where to go after setup-account: the Skill Mall, always. Owner decision 2026-12-16: interview prep is the main
 * feature, so the job setup (onboarding) is optional; it's reachable from Companies. (Was: onboarding while
 * `user.onboardedAt` is null, FE-3.)
 * @returns {string}
 */
export function afterSetupPath() {
  return "/mall";
}
