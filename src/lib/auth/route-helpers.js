/**
 * Small helpers shared by the auth routes: rate limits from plan §20.1 and turning a
 * service failure into the standard error shape.
 */
import { checkRateLimit, mailboxKey } from "../rate-limit.js";
import { clientIp, rateLimited, badRequest } from "../http.js";
import { validateEmail } from "../email-check.js";
import { logger } from "../logger.js";
import { codeResponse } from "../errors/platform-codes.js";

export const WINDOW_15_MIN = 15 * 60 * 1000;
export const HOUR = 60 * 60 * 1000;

/**
 * @param {string} key
 * @param {number} maxRequests
 * @param {number} windowMs
 * @returns {Response|null} a 429 when over the limit
 */
export function overLimit(key, maxRequests, windowMs) {
  const result = checkRateLimit(key, { maxRequests, windowMs });
  return result.allowed ? null : rateLimited(result.retryAfter);
}

/**
 * Limits for register / resend / forgot: 3 per mailbox, 10 per IP, 200 app-wide per 15 min.
 * @param {string} route
 * @param {Request} request
 * @param {string} email validated
 * @returns {Response|null}
 */
export function emailSendLimits(route, request, email) {
  const ip = overLimit(`${route}:ip:${clientIp(request)}`, 10, WINDOW_15_MIN);
  if (ip) return ip;
  const box = overLimit(`${route}:email:${mailboxKey(email)}`, 3, WINDOW_15_MIN);
  if (box) return box;
  const global = overLimit("account-email:global", 200, WINDOW_15_MIN);
  if (global) logger.error("auth", "Global account email ceiling reached", { route });
  return global;
}

/**
 * @param {unknown} value
 * @returns {{email:string}|{response:Response}}
 */
export function emailField(value) {
  const check = validateEmail(value);
  return check.ok ? { email: check.email } : { response: badRequest(check.message, "email") };
}

/**
 * Standard error response from a service result `{ok:false, code, ...extra}`.
 * @param {{code:string, [k:string]:unknown}} result
 * @returns {Response}
 */
export function failure(result) {
  const { ok: _ok, code, ...extra } = result;
  if (code === "code_invalid") {
    const left = extra.attemptsLeft ?? 0;
    extra.message = left > 0
      ? `That code isn't right. Check the code in the newest email. ${left} ${left === 1 ? "try" : "tries"} left.`
      : "That code isn't right, and it can't be tried again. Request a new email.";
    extra.attemptsLeft = left;
  }
  return codeResponse(code, extra);
}
