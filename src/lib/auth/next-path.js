/**
 * Post-sign-in redirect targets, shared by server and client (pure, no imports).
 * Adapted from AhaReading src/lib/next-path.js on 2026-11-27 (SEC-11, Brief v1 change 13):
 * a single leading `/`, never `//` or `/\`, no scheme or control characters, never `/api/`
 * and never an auth page (redirecting there after sign-in would loop). Anything else → /mall (the home).
 */

export const DEFAULT_NEXT = "/mall"; // the Skill Mall is the home (owner decision 2026-12-16)
const MAX_NEXT_LENGTH = 512;
const AUTH_PAGES = /^\/(login|register|verify|setup-account|forgot|reset)(?:[/?#]|$)/;

/**
 * @param {unknown} next
 * @returns {string|null} the path, or null when it is not a safe same-origin target
 */
export function safeNextPath(next) {
  if (typeof next !== "string" || next.length === 0 || next.length > MAX_NEXT_LENGTH) return null;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return null;
  if (next === "/" || next.startsWith("/api/") || next === "/api" || AUTH_PAGES.test(next)) return null;
  return next;
}

/**
 * @param {unknown} next
 * @returns {string} a safe target, defaulting to /mall
 */
export function nextOrDefault(next) {
  return safeNextPath(next) ?? DEFAULT_NEXT;
}
