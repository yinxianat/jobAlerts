/**
 * URL canonicalisation and registrable domains (V1-12 / SEC-P2-9, V1-16 / SEC-P2-4). Owned by
 * Backend-Platform; used by research verification, F5 generic pages and the domain code.
 *
 * `canonicalUrl` is for COMPARING URLs only. The stored and rendered URL is always the exact
 * `sources[].url` string from a tool result, never the model's spelling and never this output.
 * Rules (SEC-P2-9): WHATWG `URL`; http(s) only; reject userinfo, an explicit non-default port, IP-literal
 * and single-label hosts; lowercase scheme and punycoded host; drop a trailing host dot, the fragment, the
 * default port, tracking params and `;jsessionid=` path params; sort the remaining query; keep the path's
 * case. `http` ≠ `https`, and a trailing slash is significant.
 *
 * `registrableDomain` uses a vendored, dated Public Suffix List snapshot (both the ICANN and the private
 * sections, so `github.io`-style platforms never collapse into one domain). `.gov`, `.edu` and `.us`
 * hosts return the full host minus a leading `www.` (V1-16).
 */
import { domainToASCII } from "node:url";
import { PSL_VERSION, PSL_ICANN, PSL_PRIVATE } from "./url-canon-psl.js";

export { PSL_VERSION };

const TRACKING_EXACT = new Set(["gclid", "fbclid", "ref", "sessionid", "jsessionid", "sid"]);
const TRACKING_PREFIX = ["utm_", "mc_"];
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const FULL_HOST_TLDS = new Set(["gov", "edu", "us"]);

function isTrackingParam(key) {
  const k = key.toLowerCase();
  return TRACKING_EXACT.has(k) || TRACKING_PREFIX.some((p) => k.startsWith(p));
}

function isIpLiteral(hostname) {
  return hostname.startsWith("[") || hostname.includes(":") || IPV4.test(hostname);
}

/**
 * Parse with the WHATWG parser and apply the host rules.
 * @param {string} input
 * @returns {URL|null}
 */
function parseStrict(input) {
  if (typeof input !== "string" || input.length === 0 || input.length > 4096) return null;
  let u;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  if (u.port !== "") return null; // WHATWG already empties a default port; anything left is non-default
  let host = u.hostname.toLowerCase();
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (!host || isIpLiteral(host) || !host.includes(".")) return null;
  if (host.split(".").some((label) => label.length === 0)) return null;
  u.hostname = host;
  return u;
}

/**
 * @param {string} input
 * @returns {string|null} the canonical form, or null when the URL is not acceptable at all
 */
export function canonicalUrl(input) {
  const u = parseStrict(input);
  if (!u) return null;
  u.hash = "";
  // `;jsessionid=…` path parameters (Java servlet session ids) are tracking too.
  const path = u.pathname.replace(/;jsessionid=[^/?#;]*/gi, "");
  const kept = [...u.searchParams.entries()].filter(([k]) => !isTrackingParam(k));
  kept.sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  const query = kept.length ? `?${new URLSearchParams(kept).toString()}` : "";
  return `${u.protocol}//${u.hostname}${path}${query}`;
}

/**
 * @param {string} input a URL
 * @returns {string|null} its lowercase punycode host when the URL passes the canonicalUrl host rules
 */
export function hostOf(input) {
  return parseStrict(input)?.hostname ?? null;
}

let rules = null;
function loadRules() {
  if (rules) return rules;
  const exact = new Set();
  const wildcard = new Set();
  const exception = new Set();
  for (const block of [PSL_ICANN, PSL_PRIVATE]) {
    for (const raw of block.split("\n")) {
      if (!raw) continue;
      let rule = raw;
      let target = exact;
      if (rule.startsWith("!")) {
        target = exception;
        rule = rule.slice(1);
      } else if (rule.startsWith("*.")) {
        target = wildcard;
        rule = rule.slice(2);
      }
      const ascii = domainToASCII(rule) || rule;
      target.add(ascii.toLowerCase());
    }
  }
  rules = { exact, wildcard, exception };
  return rules;
}

/** Number of labels in the public suffix of `labels` (PSL algorithm; the default rule is "*"). */
function suffixLength(labels) {
  const { exact, wildcard, exception } = loadRules();
  let best = 1;
  for (let i = 0; i < labels.length; i += 1) {
    const candidate = labels.slice(i).join(".");
    const n = labels.length - i;
    if (exception.has(candidate)) return n - 1; // an exception rule wins outright
    if (exact.has(candidate)) best = Math.max(best, n);
    if (i > 0 && wildcard.has(candidate)) best = Math.max(best, n + 1);
  }
  return best;
}

function normaliseHost(hostOrUrl) {
  if (typeof hostOrUrl !== "string" || !hostOrUrl.trim()) return null;
  const s = hostOrUrl.trim();
  if (s.includes("/") || s.includes(":")) return hostOf(s.includes("://") ? s : `https://${s}`);
  return hostOf(`https://${s}`);
}

/**
 * @param {string} host a bare host (punycode or Unicode)
 * @returns {boolean} whether the host is itself a public suffix (ICANN or private)
 */
export function isPublicSuffix(host) {
  const h = normaliseHost(host);
  if (!h) return false;
  const labels = h.split(".");
  return suffixLength(labels) >= labels.length;
}

/**
 * @param {string} hostOrUrl a host or a URL
 * @returns {string|null} the registrable domain, or null for IPs, bare public suffixes and invalid input
 */
export function registrableDomain(hostOrUrl) {
  const h = normaliseHost(hostOrUrl);
  if (!h) return null;
  const labels = h.split(".");
  if (FULL_HOST_TLDS.has(labels.at(-1))) {
    const full = h.startsWith("www.") ? h.slice(4) : h;
    return isPublicSuffix(full) ? null : full;
  }
  const n = suffixLength(labels);
  if (n >= labels.length) return null;
  return labels.slice(-(n + 1)).join(".");
}

/**
 * @param {string} a host or URL
 * @param {string} b host or URL
 * @returns {boolean} true only when both have the same non-null registrable domain
 */
export function sameRegistrableDomain(a, b) {
  const ra = registrableDomain(a);
  return ra !== null && ra === registrableDomain(b);
}
