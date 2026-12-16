/**
 * Client-side `next` handling for the sign-in round trip. Adapted from
 * AhaReading src/lib/next-path.js + src/lib/client/next-path.js on 2026-11-27.
 * The server validates `next` again (Brief v1 change 13); this copy only keeps
 * the browser from building a login URL that points off-site or loops.
 * Pure, no imports: runs in the browser and under Vitest.
 */

export const DEFAULT_NEXT = "/mall"; // the Skill Mall is the home (owner decision 2026-12-16)
const MAX_NEXT_LENGTH = 512;

/** Pages that never need a session; a 401 on them is not "your session ended". */
export const AUTH_PATHS = ["/login", "/register", "/verify", "/setup-account", "/forgot", "/reset"];

/**
 * @param {string} pathname
 * @returns {boolean} true for the sign-in, register, verify, setup, forgot and reset pages
 */
export function isAuthPath(pathname) {
  if (typeof pathname !== "string") return false;
  return AUTH_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * @param {unknown} next
 * @returns {string|null} the path, or null when it is not a safe same-origin target
 */
export function safeNextPath(next) {
  if (typeof next !== "string" || next.length === 0 || next.length > MAX_NEXT_LENGTH) return null;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return null;
  if (next === "/") return null;
  const pathOnly = next.split(/[?#]/)[0];
  if (isAuthPath(pathOnly)) return null;
  if (pathOnly.startsWith("/api/")) return null;
  return next;
}

/**
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string} a safe target, else `fallback`
 */
export function sanitizeNext(value, fallback = DEFAULT_NEXT) {
  return safeNextPath(value) ?? fallback;
}

/**
 * The login URL that brings the user back to `next` afterwards.
 * @param {string} [next]
 * @param {{reason?:string}} [options] reason "expired" shows "Your session ended."
 * @returns {string}
 */
export function loginUrl(next, { reason } = {}) {
  const params = new URLSearchParams();
  const safe = safeNextPath(next);
  if (safe) params.set("next", safe);
  if (reason) params.set("reason", reason);
  const qs = params.toString();
  return qs ? `/login?${qs}` : "/login";
}
