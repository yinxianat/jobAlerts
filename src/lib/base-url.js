/**
 * Public origin for email links and the same-origin check. Adapted from AhaReading
 * src/lib/base-url.js on 2026-11-27. Never derived from request headers: a forged `Host`
 * would mail a victim a genuine token pointing at the attacker's site (Leeway rule 1).
 */
import { isProduction } from "./env.js";

const DEV_FALLBACK = "http://localhost:3000";

/**
 * Why BASE_URL is unusable, or null when it is fine.
 * @returns {null|"missing"|"unresolved_template"|"invalid"}
 */
export function baseUrlProblem() {
  const configured = (process.env.BASE_URL ?? "").trim();
  if (!configured) return "missing";
  // A Railway reference like ${{RAILWAY_PUBLIC_DOMAIN}} that was never expanded.
  if (/\$\{/.test(configured)) return "unresolved_template";
  try {
    const url = new URL(configured);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "invalid";
  } catch {
    return "invalid";
  }
  return null;
}

/**
 * @returns {string} origin without a trailing slash
 * @throws in production when BASE_URL is missing, templated, or not an http(s) URL
 */
export function getBaseUrl() {
  const problem = baseUrlProblem();
  if (!problem) return process.env.BASE_URL.trim().replace(/\/+$/, "");
  if (isProduction()) {
    const reasons = {
      missing: "BASE_URL must be set in production (e.g. https://your-app.up.railway.app).",
      unresolved_template: "BASE_URL contains an unexpanded ${...} template. Set it to the real public URL.",
      invalid: "BASE_URL is not a valid http(s) URL.",
    };
    throw new Error(reasons[problem]);
  }
  return DEV_FALLBACK;
}

/** @returns {string} the origin (scheme://host[:port]) of BASE_URL */
export function getBaseOrigin() {
  return new URL(getBaseUrl()).origin;
}
