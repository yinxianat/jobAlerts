/**
 * Helpers shared by the platform adapters (plan §9.1, Brief v1 change 21): key validation,
 * status mapping before parsing, safe JSON parsing, posting-URL rules and field normalisers.
 */
import { SourceError } from "../errors.js";
import { cleanLine } from "../../extract.js";
import { CHECK_PAGE_RESERVE_MS, PAGE_BUDGET } from "../../timeouts.js";

/** Every platformKey is interpolated into a constant API host only after this check. */
export const PLATFORM_KEY_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

export { PAGE_BUDGET };

/**
 * @param {unknown} key
 * @returns {string} the key
 * @throws {SourceError} not_found for a key that could break out of the API path
 */
export function assertPlatformKey(key) {
  if (typeof key !== "string" || !PLATFORM_KEY_PATTERN.test(key) || key === "." || key === "..") {
    throw new SourceError("not_found", { detail: "invalid_platform_key" });
  }
  return key;
}

/**
 * @param {unknown} key
 * @returns {boolean} whether a key from a URL is usable
 */
export function isValidPlatformKey(key) {
  return typeof key === "string" && PLATFORM_KEY_PATTERN.test(key) && key !== "." && key !== "..";
}

/**
 * @param {{headers?:object}} res
 * @returns {string} the response's lower-cased content type ("" when absent)
 */
export function contentTypeOf(res) {
  const raw = res?.headers?.["content-type"];
  return String(Array.isArray(raw) ? raw[0] ?? "" : raw ?? "").toLowerCase();
}

/**
 * Classify an HTTP status before any body parsing (Ashby's 404 is plain text).
 * A 429 or 403 whose body is `text/html` from a JSON or feed endpoint is a bot challenge
 * (Workday's "Security Check" page, ENG-P2-10), so it maps to `blocked`, never to the
 * transient `rate_limited` that would mute the flag forever (V1-21).
 * @param {{status:number, headers?:object}} res
 * @param {{api?:boolean}} [options] `api` (default true): the endpoint serves JSON or XML, not
 *   HTML. Generic careers pages pass `api:false`, where an HTML 429 is real rate limiting.
 * @throws {SourceError} for any non-2xx status
 */
export function assertOkStatus(res, { api = true } = {}) {
  const s = res.status;
  if (s >= 200 && s < 300) return;
  if (s === 404 || s === 410 || s === 400) throw new SourceError("not_found", { httpStatus: s, detail: `status_${s}` });
  if (s === 401 || s === 403) throw new SourceError("blocked", { httpStatus: s, detail: `status_${s}` });
  if (s === 429 && api && contentTypeOf(res).startsWith("text/html")) throw new SourceError("blocked", { httpStatus: s, detail: "status_429_html_challenge" });
  if (s === 429) {
    const ra = Number(res.headers?.["retry-after"]);
    throw new SourceError("rate_limited", { httpStatus: s, detail: "status_429", retryAfter: Number.isFinite(ra) ? ra : undefined });
  }
  if (s >= 500) throw new SourceError("server_error", { httpStatus: s, detail: `status_${s}` });
  throw new SourceError("parse_error", { httpStatus: s, detail: `status_${s}` });
}

/**
 * @param {string} text
 * @param {number} [httpStatus]
 * @returns {unknown}
 * @throws {SourceError} parse_error
 */
export function parseJson(text, httpStatus) {
  try {
    return JSON.parse(text);
  } catch {
    throw new SourceError("parse_error", { httpStatus, detail: "invalid_json" });
  }
}

/**
 * The posting link to store: the API's URL when it is https: (custom domains are fine),
 * otherwise the platform URL we build ourselves (Brief v1 change 21).
 * @param {unknown} candidate
 * @param {string} fallback
 * @returns {string}
 */
export function postingUrl(candidate, fallback) {
  if (typeof candidate === "string" && candidate.length <= 2048) {
    try {
      const u = new URL(candidate);
      if (u.protocol === "https:" && !u.username && !u.password) return u.href;
    } catch {
      // fall through
    }
  }
  return fallback;
}

/**
 * Workplace from platform hints and location text.
 * @param {{type?:unknown, remote?:unknown, hybrid?:unknown, text?:unknown}} hints
 * @returns {"ONSITE"|"HYBRID"|"REMOTE"|"UNKNOWN"}
 */
export function workplaceFrom({ type, remote, hybrid, text } = {}) {
  const t = String(type ?? "").toLowerCase().replace(/[\s_-]/g, "");
  if (t === "remote") return "REMOTE";
  if (t === "hybrid") return "HYBRID";
  if (t === "onsite" || t === "inoffice" || t === "inperson") return "ONSITE";
  if (remote === true) return "REMOTE";
  if (hybrid === true) return "HYBRID";
  const l = String(text ?? "").toLowerCase();
  if (/\bhybrid\b/.test(l)) return "HYBRID";
  if (/\bremote\b/.test(l)) return "REMOTE";
  return "UNKNOWN";
}

/**
 * @param {unknown} value ISO string or epoch ms
 * @returns {Date|null}
 */
export function parseDate(value) {
  if (value === null || value === undefined || value === "") return null;
  const d = typeof value === "number" ? new Date(value) : new Date(String(value));
  const t = d.getTime();
  // Reject nonsense (before 2000 or more than a year ahead).
  if (!Number.isFinite(t) || t < 946684800000 || t > Date.now() + 366 * 86400000) return null;
  return d;
}

/**
 * Salary integer as published, or null.
 * @param {unknown} value
 * @returns {number|null}
 */
export function salaryInt(value) {
  const n = typeof value === "number" ? value : Number(String(value ?? "").replace(/[,$\s]/g, ""));
  if (!Number.isFinite(n) || n <= 0 || n > 10_000_000) return null;
  return Math.round(n);
}

/**
 * A job with every required field present and trimmed, or null when unusable.
 * @param {object} job
 * @returns {object|null} NormalizedJob
 */
export function finishJob(job) {
  const externalId = cleanLine(job.externalId, 200);
  const title = cleanLine(job.title, 300);
  if (!externalId || !title || !job.url) return null;
  const salaryMin = job.salaryMin ?? null;
  const salaryMax = job.salaryMax ?? null;
  return {
    externalId,
    title,
    url: job.url,
    locationText: cleanLine(job.locationText, 300) || null,
    locations: Array.isArray(job.locations) && job.locations.length ? job.locations.slice(0, 20) : null,
    workplace: job.workplace ?? "UNKNOWN",
    department: cleanLine(job.department, 200) || null,
    descriptionText: job.descriptionText || null,
    salaryMin,
    salaryMax: salaryMax !== null && salaryMin !== null && salaryMax < salaryMin ? null : salaryMax,
    salaryPeriod: salaryMin !== null || salaryMax !== null ? cleanLine(job.salaryPeriod, 30) || null : null,
    postedAt: job.postedAt ?? null,
  };
}

/**
 * Whether one more page fits before the work item's deadline (ENG-R1-8, R2-25). With no
 * deadline (probe, tests) every page fits; otherwise a page must leave CHECK_PAGE_RESERVE_MS
 * for its own fetch and the diff transaction, else the adapter returns complete:false.
 * @param {number|undefined} deadlineAt epoch ms
 * @param {number} [now]
 * @returns {boolean}
 */
export function nextPageFits(deadlineAt, now = Date.now()) {
  return !Number.isFinite(deadlineAt) || now + CHECK_PAGE_RESERVE_MS < deadlineAt;
}

/**
 * Deduplicate by externalId (a platform listing the same id twice must not break the diff).
 * @param {object[]} jobs
 * @returns {object[]}
 */
export function uniqueJobs(jobs) {
  const seen = new Set();
  const out = [];
  for (const j of jobs) {
    if (!j || seen.has(j.externalId)) continue;
    seen.add(j.externalId);
    out.push(j);
  }
  return out;
}

/**
 * A readable company name from a board key ("acme-corp" → "Acme Corp").
 * @param {string} key
 * @returns {string}
 */
export function nameFromKey(key) {
  return String(key ?? "")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .slice(0, 120);
}

/**
 * First path segment of a URL, if any.
 * @param {URL} u
 * @returns {string}
 */
export function firstSegment(u) {
  return decodeURIComponent(u.pathname.split("/").filter(Boolean)[0] ?? "");
}

/**
 * @param {string} raw
 * @returns {URL|null}
 */
export function tryUrl(raw) {
  try {
    return new URL(String(raw).trim());
  } catch {
    return null;
  }
}
