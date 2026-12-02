/**
 * Environment access. Adapted from AhaReading src/lib/env.js on 2026-11-27.
 *
 * Secrets are resolved lazily (never at module load) so `next build` works without
 * production secrets, while any real auth operation fails closed. Pure: no imports,
 * safe for any module (including the alert path) to use.
 *
 * CareerPlans additions: `isProduction()` also trusts RAILWAY_ENVIRONMENT (the worker is
 * plain `node`, so NODE_ENV may be unset there), and `assertSafeConfig()` refuses to start
 * a production process with test doubles or weak secrets (Brief v1 change 16, SEC-6).
 */

/** Shortest accepted HMAC key. A short key can be brute-forced offline. */
export const MIN_SECRET_LENGTH = 32;

/** Placeholders shipped in .env.example; a production secret equal to one is refused. */
export const TEMPLATE_PLACEHOLDERS = Object.freeze([
  "replace-with-openssl-rand-hex-32",
  "replace-with-a-different-hex-32",
]);

/** Variables that are test doubles and must never be set in production. */
export const LOCAL_ONLY_SWITCHES = Object.freeze(["AI_MOCK", "SOURCE_FETCH_ALLOWLIST", "DEV_EMAIL_LINKS", "SOURCE_API_BASE_OVERRIDE"]);

const GENERATE_HINT = "Generate one with: openssl rand -hex 32";

/**
 * True in a deployed environment. `next start` sets NODE_ENV=production; Railway sets
 * RAILWAY_ENVIRONMENT on every service, including a worker that forgot NODE_ENV.
 * @returns {boolean}
 */
export function isProduction() {
  return process.env.NODE_ENV === "production" || Boolean(process.env.RAILWAY_ENVIRONMENT);
}

/**
 * Whether BASE_URL points at this machine (host `localhost` or `127.0.0.1`).
 * @returns {boolean}
 */
export function baseUrlIsLoopback() {
  try {
    const host = new URL((process.env.BASE_URL ?? "").trim()).hostname;
    return host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
}

/**
 * Whether the local-only test doubles (LOCAL_ONLY_SWITCHES) may take effect: never in
 * production, and only when BASE_URL is loopback (R2-20, SEC-R1-6). Defence in depth for a
 * deploy that is neither Railway nor NODE_ENV=production but serves real users.
 * @returns {boolean}
 */
export function localSwitchesAllowed() {
  return !isProduction() && baseUrlIsLoopback();
}

/** @param {string} name @returns {boolean} true when the named variable holds a non-blank value. */
export function isSet(name) {
  const value = process.env[name];
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Why a signing secret is unusable, or null when it is fine.
 * @param {string} name
 * @returns {null|"missing"|"weak"|"placeholder"}
 */
export function secretProblem(name) {
  const value = process.env[name];
  if (typeof value !== "string" || value.trim().length === 0) return "missing";
  if (TEMPLATE_PLACEHOLDERS.includes(value.trim())) return "placeholder";
  if (Buffer.byteLength(value.trim(), "utf8") < MIN_SECRET_LENGTH) return "weak";
  return null;
}

function required(name) {
  const problem = secretProblem(name);
  if (problem === "missing") throw new Error(`${name} is not set. ${GENERATE_HINT}`);
  if (problem === "weak") throw new Error(`${name} is shorter than ${MIN_SECRET_LENGTH} bytes. ${GENERATE_HINT}`);
  if (problem === "placeholder") throw new Error(`${name} is still the .env.example placeholder. ${GENERATE_HINT}`);
  return process.env[name].trim();
}

/** @returns {string} HMAC key for session tokens. @throws when SESSION_SECRET is unusable. */
export function getSessionSecret() {
  return required("SESSION_SECRET");
}

/** @returns {string} HMAC key for email links and codes. @throws when EMAIL_TOKEN_SECRET is unusable. */
export function getEmailTokenSecret() {
  return required("EMAIL_TOKEN_SECRET");
}

/**
 * Admin allow-list from ADMIN_EMAILS: split on commas, trimmed, lowercased. Empty means
 * nobody is bootstrapped as admin, never everybody (Leeway rule 47, Brief v1 change 14).
 * @returns {string[]}
 */
export function getAdminEmails() {
  const raw = process.env.ADMIN_EMAILS ?? "";
  return [...new Set(raw.split(",").map((e) => e.trim().toLowerCase()).filter((e) => e.length > 0 && e.includes("@")))];
}

/**
 * Integer from an env var, clamped; blank, garbage or below `min` falls back (Leeway rule 18).
 * @param {string} name
 * @param {{fallback:number, min:number, max:number}} bounds
 * @returns {number}
 */
export function intFromEnv(name, { fallback, min, max }) {
  const parsed = Number.parseInt(process.env[name] ?? "", 10);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  return Math.min(parsed, max);
}

/**
 * A positive finite number from an env var, or the fallback (Brief v1 change 35).
 * @param {string} name
 * @param {number} fallback
 * @returns {{value:number, valid:boolean}} valid=false when the variable was set but unusable
 */
export function positiveNumberFromEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return { value: fallback, valid: true };
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) return { value: parsed, valid: true };
  return { value: fallback, valid: false };
}

/**
 * Configuration that must stop a production process (Brief v1 change 16). Empty outside
 * production. Names of problems only, never values.
 * @returns {string[]} problem codes
 */
export function unsafeConfigProblems() {
  if (!isProduction()) return [];
  const problems = [];
  for (const name of LOCAL_ONLY_SWITCHES) if (isSet(name)) problems.push(`${name.toLowerCase()}_set_in_production`);
  for (const name of ["SESSION_SECRET", "EMAIL_TOKEN_SECRET"]) {
    const problem = secretProblem(name);
    if (problem) problems.push(`${name.toLowerCase()}_${problem}`);
  }
  if (isSet("SESSION_SECRET") && process.env.SESSION_SECRET.trim() === (process.env.EMAIL_TOKEN_SECRET ?? "").trim()) {
    problems.push("secrets_equal");
  }
  const base = (process.env.BASE_URL ?? "").trim();
  if (!/^https:\/\/[^\s$]+$/.test(base)) problems.push("base_url_not_https");
  if (process.env.RAILWAY_ENVIRONMENT && process.env.NODE_ENV !== "production") problems.push("node_env_not_production_on_railway");
  return problems;
}

/**
 * Local-only switches that are set outside production while BASE_URL is not loopback, so
 * they are ignored (R2-20).
 * @returns {string[]} variable names
 */
export function ignoredLocalSwitches() {
  if (isProduction() || baseUrlIsLoopback()) return [];
  return LOCAL_ONLY_SWITCHES.filter((name) => isSet(name));
}

/**
 * Called at start by both processes. In production, any unsafe configuration exits the
 * process non-zero so a misconfigured deploy never goes live.
 * @param {{exit?:(code:number)=>void, label?:string}} [options] `exit` is a test seam
 * @returns {string[]} the problems found (empty when safe)
 */
export function assertSafeConfig({ exit = (code) => process.exit(code), label = "process" } = {}) {
  const ignored = ignoredLocalSwitches();
  if (ignored.length > 0) {
    // Names only, never values. The switches are already inert (localSwitchesAllowed); this says why.
    console.error(`[CRITICAL] [config] local-only switches are set but BASE_URL is not loopback, so they are ignored | ${ignored.join(", ")}`);
  }
  const problems = unsafeConfigProblems();
  if (problems.length > 0) {
    console.error(`[CRITICAL] [config] refusing to start ${label}: unsafe production configuration | ${problems.join(", ")}`);
    exit(1);
  }
  return problems;
}

/**
 * Dev-only email shortcut: `devLink`/`devCode` in auth responses (Brief v1 change 16, R2-20).
 * @returns {boolean}
 */
export function devEmailLinksEnabled() {
  return localSwitchesAllowed() && process.env.DEV_EMAIL_LINKS === "1";
}
