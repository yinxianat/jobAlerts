/**
 * `politeFetch`: the only way source code reaches the network (plan §9.3, Brief v1 changes
 * 19–22, 31). Built on url-guard's pinned-DNS `guardedRequest`, never global fetch.
 * - one request in flight per host, with a gap between requests: 250 ms for the ATS API
 *   hosts, 1 s for everything else (HTML pages, USAJOBS)
 * - a 429/503 with a short Retry-After is retried once inside the deadline; a longer one
 *   cools the host down for later requests
 * - `User-Agent: CareerPlansBot/1.0 (+{BASE_URL}/bot)`; a custom user-agent and the
 *   USAJOBS key are sent only to data.usajobs.gov, which may never redirect off-host
 * - SOURCE_FETCH_ALLOWLIST (loopback host:port only) applies only outside production
 * Errors are SourceErrors; a non-2xx status is returned for the adapter to classify.
 */
import { guardedRequest, parseLoopbackAllowList, UrlGuardError, MAX_BYTES, MAX_JSON_BYTES, HTML_TYPES, JSON_TYPES } from "../url-guard.js";
import { localSwitchesAllowed } from "../env.js";
import { FETCH_MS, HOST_GAP_ATS_API_MS, HOST_GAP_HTML_MS, MAX_HOST_COOLDOWN_MS, SHORT_RETRY_AFTER_MS } from "../timeouts.js";
import { SourceError } from "./errors.js";

/** Hosts of the public ATS JSON APIs (shorter politeness gap, ENG-9). */
export const ATS_API_HOSTS = Object.freeze(["boards-api.greenhouse.io", "api.lever.co", "api.eu.lever.co", "api.ashbyhq.com", "api.smartrecruiters.com"]);
/**
 * Phase 2 e2e override hosts (V1-13, SEC-P2-19): an EXPLICIT list of exact host patterns, never "any host".
 * Owned by Backend-Platform. Same gates as the vendor hosts: not in production, loopback BASE_URL, and a
 * loopback SOURCE_API_BASE_OVERRIDE that is also in SOURCE_FETCH_ALLOWLIST.
 */
export const OVERRIDE_HOST_PATTERNS = Object.freeze([
  /^apply\.workable\.com$/,
  /^www\.governmentjobs\.com$/,
  /^projects\.propublica\.org$/,
  /^mock-careers\.test$/,
]);
/** Content types accepted for `accept: "xml"` (NEOGOV RSS; Backend-Sources R1), with the 16 MB JSON-size cap. */
export const XML_TYPES = Object.freeze(["application/rss+xml", "application/xml", "text/xml", "application/atom+xml"]);
const XML_ACCEPT = "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8";
/** The only host that may receive a custom user-agent or an API key (Brief v1 change 20). */
export const USAJOBS_HOST = "data.usajobs.gov";
const KEY_HEADERS = ["authorization-key", "authorization"];
const MAX_HOSTS = 1000;
const SHORT_RETRY_MS = SHORT_RETRY_AFTER_MS;
const MAX_COOLDOWN_MS = MAX_HOST_COOLDOWN_MS;

/** host → {tail: Promise, nextAt: number}. Bounded: the oldest host is dropped past MAX_HOSTS. */
const hosts = new Map();

function hostState(host) {
  let s = hosts.get(host);
  if (!s) {
    if (hosts.size >= MAX_HOSTS) hosts.delete(hosts.keys().next().value);
    s = { tail: Promise.resolve(), nextAt: 0 };
    hosts.set(host, s);
  }
  return s;
}

/** @param {string} host @returns {number} politeness gap in ms */
export function hostGapMs(host) {
  return ATS_API_HOSTS.includes(host) ? HOST_GAP_ATS_API_MS : HOST_GAP_HTML_MS;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new SourceError("timeout", { detail: "aborted" }));
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, Math.max(0, ms));
    function onAbort() {
      clearTimeout(t);
      reject(new SourceError("timeout", { detail: "aborted" }));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Serialise work per host: `fn` starts after the previous request and the gap. */
async function withHostSlot(host, signal, fn) {
  const state = hostState(host);
  const prev = state.tail;
  let release;
  state.tail = new Promise((r) => (release = r));
  try {
    await prev;
    await sleep(state.nextAt - Date.now(), signal);
    return await fn(state);
  } finally {
    state.nextAt = Math.max(state.nextAt, Date.now() + hostGapMs(host));
    release();
  }
}

function botUserAgent() {
  const base = (process.env.BASE_URL ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\/[^\s$]+$/.test(base) ? `CareerPlansBot/1.0 (+${base}/bot)` : "CareerPlansBot/1.0";
}

/** @returns {Set<string>} the loopback allow-list, or empty in production (Brief v1 change 22) */
export function activeAllowList() {
  if (!localSwitchesAllowed()) return new Set();
  return parseLoopbackAllowList(process.env.SOURCE_FETCH_ALLOWLIST);
}

function parseRetryAfter(value) {
  if (!value) return null;
  const n = Number(value);
  if (Number.isFinite(n) && n >= 0) return n * 1000;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}

/**
 * Map a url-guard error to a source error code.
 * @param {UrlGuardError} err
 * @returns {SourceError}
 */
export function sourceErrorFromGuard(err) {
  if (!(err instanceof UrlGuardError)) return new SourceError("network", { detail: String(err?.code || "error") });
  if (err.code === "url_blocked") return new SourceError("url_blocked", { detail: String(err.detail ?? "") });
  if (err.code === "url_not_readable") {
    return err.detail === "too_large" ? new SourceError("too_large", { detail: "too_large" }) : new SourceError("parse_error", { detail: String(err.detail ?? "") });
  }
  if (err.detail === "timeout" || err.detail === "dns_timeout" || err.detail === "aborted") return new SourceError("timeout", { detail: err.detail });
  return new SourceError("network", { detail: String(err.detail ?? "") });
}

/**
 * Test seam (orchestrator decision 2026-11-29, Features report §8): outside production only, when
 * SOURCE_API_BASE_OVERRIDE is a loopback http(s) origin that is also in SOURCE_FETCH_ALLOWLIST, requests to
 * the fixed vendor API hosts are sent to `<override>/<original host><path>` so e2e tests can serve fixture
 * boards. assertSafeConfig() refuses to start in production when the variable is set.
 * @param {URL} parsed
 * @returns {string|null} the rewritten URL, or null when no override applies
 */
export function apiOverrideUrl(parsed) {
  const raw = (process.env.SOURCE_API_BASE_OVERRIDE ?? "").trim();
  if (!raw || !localSwitchesAllowed()) return null;
  const host = parsed.hostname.toLowerCase();
  if (!ATS_API_HOSTS.includes(host) && host !== USAJOBS_HOST && !OVERRIDE_HOST_PATTERNS.some((re) => re.test(host))) return null;
  let base;
  try {
    base = new URL(raw);
  } catch {
    return null;
  }
  if (!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname) || !activeAllowList().has(base.host)) return null;
  return `${base.origin}/${host}${parsed.pathname}${parsed.search}`;
}

/**
 * Polite, SSRF-guarded HTTP request.
 * @param {string} url
 * @param {{signal?:AbortSignal, method?:string, headers?:Record<string,string>, body?:string,
 *   maxBytes?:number, accept?:"json"|"xml"|"html"|string, sameHostRedirectsOnly?:boolean, timeoutMs?:number, transport?:Function, lookup?:Function}} [options]
 *   `accept: "json"` selects JSON content types and the 16 MB cap; "xml" selects XML_TYPES and the 16 MB cap;
 *   "html" (default) 2 MB HTML/text. `sameHostRedirectsOnly: true` refuses any off-host redirect hop
 *   (always on for USAJOBS; robots.txt sends it, Backend-Sources R2).
 *   `transport`/`lookup` are test seams passed to guardedRequest.
 * @returns {Promise<{status:number, url:string, headers:Record<string,string|string[]>, text:string}>}
 * @throws {SourceError} url_blocked | timeout | network | too_large | parse_error
 */
export async function politeFetch(url, options = {}) {
  const { signal, method = "GET", body, accept = "html", timeoutMs = FETCH_MS, transport, lookup } = options;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new SourceError("url_blocked", { detail: "bad_url" });
  }
  const host = parsed.host.toLowerCase();
  // Non-production e2e seam; the politeness slot stays keyed on the real vendor host.
  const target = apiOverrideUrl(parsed) ?? url;
  const isUsajobs = parsed.hostname.toLowerCase() === USAJOBS_HOST;
  const headers = {};
  for (const [k, v] of Object.entries(options.headers ?? {})) headers[k.toLowerCase()] = v;
  let userAgent = botUserAgent();
  if (headers["user-agent"]) {
    if (isUsajobs) userAgent = headers["user-agent"];
    delete headers["user-agent"];
  }
  if (!isUsajobs) for (const k of KEY_HEADERS) delete headers[k];
  const json = accept === "json";
  const xml = accept === "xml";
  const request = {
    method,
    headers,
    body,
    accept: json ? "application/json" : xml ? XML_ACCEPT : accept === "html" ? "text/html,application/xhtml+xml,text/plain;q=0.9" : accept,
    allowedTypes: json ? JSON_TYPES : xml ? XML_TYPES : HTML_TYPES,
    maxBytes: options.maxBytes ?? (json || xml ? MAX_JSON_BYTES : MAX_BYTES),
    userAgent,
    sameHostRedirectsOnly: isUsajobs || options.sameHostRedirectsOnly === true,
    allowList: activeAllowList(),
    signal,
    lookup,
    transport,
  };

  return withHostSlot(host, signal, async (state) => {
    const deadline = Date.now() + timeoutMs;
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await guardedRequest(target, { ...request, timeoutMs: Math.max(1, deadline - Date.now()) });
      } catch (err) {
        throw sourceErrorFromGuard(err);
      }
      if (res.status === 429 || res.status === 503) {
        const wait = parseRetryAfter(res.headers?.["retry-after"]);
        if (wait !== null) state.nextAt = Math.max(state.nextAt, Date.now() + Math.min(wait, MAX_COOLDOWN_MS));
        if (attempt === 0 && wait !== null && wait <= SHORT_RETRY_MS && Date.now() + wait < deadline - 1000) {
          await sleep(wait, signal);
          continue;
        }
      }
      return { status: res.status, url: res.url, headers: res.headers, text: res.text };
    }
  });
}

/** Test seam: forget every host's queue and gap. */
export function _resetPoliteness() {
  hosts.clear();
}
