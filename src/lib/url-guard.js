import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { DNS_MS, FETCH_MS } from "./timeouts.js";

/**
 * SSRF guard for every outbound fetch whose URL came from a user, an AI or a third party.
 * Adapted from AhaReading src/lib/url-guard.js on 2026-11-27 (Brief v1 change 19, ENG-1):
 * `isPrivateAddress`, `parsePublicUrl`, `resolvePublicAddresses`, `assertPublicUrl` and
 * `pinnedLookup` are unchanged. AhaReading's `safeFetch` (GET-only, HTML-only, 2 MB, 5 s) is
 * replaced by `guardedRequest`, which job-board APIs need (JSON, custom headers, POST).
 * - http/https only, ports 80/443 only, no credentials in the URL
 * - every resolved address must be public (one private record rejects the host)
 * - the socket connects to the address we vetted (custom `lookup`), so a DNS answer that
 *   changes between check and connect (rebinding) cannot reach an internal host. Never
 *   global `fetch`/undici: they re-resolve DNS.
 * - redirects followed manually (max 3), each hop re-checked; credentials and custom
 *   headers are dropped when the host changes; 301/302/303 become a body-less GET
 * - 10 s overall deadline (DNS included), 2 MB HTML / 16 MB JSON caps, content-type allow-list
 */
export const MAX_REDIRECTS = 3;
export const FETCH_TIMEOUT_MS = FETCH_MS;
/** HTML/text pages (probe, generic pages). */
export const MAX_BYTES = 2 * 1024 * 1024;
/** ATS adapter JSON (Greenhouse with content is ~3 MB for a large board; ENG-1). */
export const MAX_JSON_BYTES = 16 * 1024 * 1024;
// getaddrinfo runs on the libuv threadpool and ignores our deadline; we stop waiting after this.
export const DNS_TIMEOUT_MS = DNS_MS;
export const HTML_TYPES = Object.freeze(["text/html", "text/plain", "application/xhtml+xml"]);
export const JSON_TYPES = Object.freeze(["application/json", "application/problem+json"]);

/** Error with a user-facing code: url_blocked | url_unreachable | url_not_readable. */
export class UrlGuardError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = "UrlGuardError";
    this.code = code;
    this.detail = detail;
  }
}

const BLOCKED_MSG = "That address can't be checked. Use a public https:// link.";

// ─── Address classification ─────────────────────────

function ipv4ToInt(ip) {
  const parts = ip.split(".").map(Number);
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

const V4_BLOCKS = [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local incl. cloud metadata 169.254.169.254
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
].map(([base, bits]) => ({ base: ipv4ToInt(base), mask: bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0 }));

function isBlockedV4(ip) {
  const n = ipv4ToInt(ip);
  return V4_BLOCKS.some(({ base, mask }) => ((n & mask) >>> 0) === ((base & mask) >>> 0));
}

/** Parse an IPv6 literal into 16 bytes, or null. Handles "::" and a trailing dotted quad. */
function parseV6(ip) {
  let addr = ip.toLowerCase().replace(/%.*$/, "");
  if (addr.includes(".")) {
    // Rewrite a trailing dotted quad (::ffff:127.0.0.1) as two hex groups.
    const lastColon = addr.lastIndexOf(":");
    const v4 = addr.slice(lastColon + 1);
    if (!net.isIPv4(v4)) return null;
    const n = ipv4ToInt(v4);
    addr = `${addr.slice(0, lastColon + 1)}${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const toGroups = (s) => (s ? s.split(":") : []);
  const head = toGroups(halves[0]);
  const rest = halves.length === 2 ? toGroups(halves[1]) : [];
  let groups = head;
  if (halves.length === 2) {
    const fill = 8 - head.length - rest.length;
    if (fill < 1) return null;
    groups = [...head, ...Array(fill).fill("0"), ...rest];
  }
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  const bytes = [];
  for (const g of groups) {
    const w = parseInt(g, 16);
    bytes.push((w >> 8) & 0xff, w & 0xff);
  }
  return bytes;
}

function bytesToV4(bytes, offset) {
  return `${bytes[offset]}.${bytes[offset + 1]}.${bytes[offset + 2]}.${bytes[offset + 3]}`;
}

function isBlockedV6(ip) {
  const b = parseV6(ip);
  if (!b) return true; // unparseable → refuse
  const allZeroUpTo = (n) => b.slice(0, n).every((x) => x === 0);
  if (allZeroUpTo(15) && (b[15] === 0 || b[15] === 1)) return true; // :: and ::1
  if (allZeroUpTo(10) && b[10] === 0xff && b[11] === 0xff) return isBlockedV4(bytesToV4(b, 12)); // ::ffff:a.b.c.d
  if (allZeroUpTo(8) && b[8] === 0xff && b[9] === 0xff && b[10] === 0 && b[11] === 0) return isBlockedV4(bytesToV4(b, 12)); // ::ffff:0:a.b.c.d (SIIT)
  if (allZeroUpTo(12)) return true; // deprecated IPv4-compatible ::a.b.c.d
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return true; // 64:ff9b::/96 NAT64 → could reach internal v4
  if (b[0] === 0x01 && b[1] === 0x00 && b.slice(2, 8).every((x) => x === 0)) return true; // 100::/64 discard-only
  if ((b[0] & 0xfe) === 0xfc) return true; // fc00::/7 unique local
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true; // fe80::/10 link-local
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return true; // fec0::/10 site-local (deprecated)
  if (b[0] === 0xff) return true; // multicast
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true; // 2001:db8::/32 documentation
  if (b[0] === 0x20 && b[1] === 0x02) return isBlockedV4(bytesToV4(b, 2)); // 6to4 embeds a v4
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) return true; // Teredo
  return false;
}

/**
 * True if `ip` is not a public unicast address (private, loopback, link-local, metadata,
 * reserved, multicast, documentation, IPv4-mapped/embedded private, or unparseable).
 * @param {string} ip
 * @returns {boolean}
 */
export function isPrivateAddress(ip) {
  if (typeof ip !== "string") return true;
  const family = net.isIP(ip.replace(/%.*$/, ""));
  if (family === 4) return isBlockedV4(ip);
  if (family === 6) return isBlockedV6(ip);
  return true;
}

// ─── URL + DNS checks ───────────────────────────────

/**
 * Parse and statically check a URL (scheme, port, credentials, literal IPs).
 * @param {string} raw
 * @returns {URL}
 * @throws {UrlGuardError}
 */
export function parsePublicUrl(raw) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 2000) {
    throw new UrlGuardError("url_blocked", "Paste a full link that starts with http:// or https:// (up to 2,000 characters).");
  }
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new UrlGuardError("url_blocked", "That doesn't look like a web link. Paste a full link that starts with http:// or https://.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new UrlGuardError("url_blocked", BLOCKED_MSG, "scheme");
  if (url.username || url.password) throw new UrlGuardError("url_blocked", BLOCKED_MSG, "credentials");
  if (url.port && url.port !== "80" && url.port !== "443") throw new UrlGuardError("url_blocked", BLOCKED_MSG, "port");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host) throw new UrlGuardError("url_blocked", BLOCKED_MSG, "host");
  if (net.isIP(host) && isPrivateAddress(host)) throw new UrlGuardError("url_blocked", BLOCKED_MSG, "private_literal");
  url.hash = "";
  return url;
}

/**
 * Resolve a hostname and return its addresses only if every one is public.
 * @param {string} host
 * @param {{lookup?: Function, timeoutMs?: number}} [options] injectable resolver with dns.promises.lookup's
 *   shape; the lookup is abandoned after `timeoutMs` (a slow authoritative server must not hold the request)
 * @returns {Promise<Array<{address: string, family: number}>>}
 * @throws {UrlGuardError}
 */
export async function resolvePublicAddresses(host, { lookup = dns.promises.lookup, timeoutMs = DNS_TIMEOUT_MS } = {}) {
  const bare = host.replace(/^\[|\]$/g, "");
  const family = net.isIP(bare);
  if (family) {
    if (isPrivateAddress(bare)) throw new UrlGuardError("url_blocked", BLOCKED_MSG, "private_literal");
    return [{ address: bare, family }];
  }
  let records;
  let timer;
  try {
    const expired = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error("dns timeout"), { code: "ETIMEDOUT" })), Math.max(1, timeoutMs));
    });
    records = await Promise.race([lookup(bare, { all: true, verbatim: true }), expired]);
  } catch (err) {
    if (err?.code === "ETIMEDOUT") {
      throw new UrlGuardError("url_unreachable", "That website took too long to respond. Try again in a few minutes.", "dns_timeout");
    }
    throw new UrlGuardError("url_unreachable", "We couldn't find that website. Check the link for typos and try again.", err?.code);
  } finally {
    clearTimeout(timer);
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new UrlGuardError("url_unreachable", "We couldn't find that website. Check the link for typos and try again.", "no_records");
  }
  if (records.some((r) => isPrivateAddress(r.address))) throw new UrlGuardError("url_blocked", BLOCKED_MSG, "private_dns");
  return records.map((r) => ({ address: r.address, family: r.family || net.isIP(r.address) }));
}

/**
 * Check a URL end to end (static checks + DNS) without fetching it.
 * @param {string} raw
 * @param {{lookup?: Function, timeoutMs?: number}} [options]
 * @returns {Promise<{url: URL, addresses: Array<{address: string, family: number}>}>}
 */
export async function assertPublicUrl(raw, options) {
  const url = parsePublicUrl(raw);
  const addresses = await resolvePublicAddresses(url.hostname, options);
  return { url, addresses };
}

/**
 * Build a socket `lookup` that answers only with pre-vetted addresses, so the connection
 * cannot be pointed elsewhere after the check.
 * @param {Array<{address: string, family: number}>} addresses
 */
export function pinnedLookup(addresses) {
  return (hostname, options, callback) => {
    const cb = typeof options === "function" ? options : callback;
    const opts = typeof options === "object" && options ? options : {};
    const usable = addresses.filter((a) => !isPrivateAddress(a.address) && (!opts.family || opts.family === a.family));
    if (usable.length === 0) {
      cb(Object.assign(new Error("no vetted address"), { code: "ENOTFOUND" }));
      return;
    }
    if (opts.all) cb(null, usable);
    else cb(null, usable[0].address, usable[0].family);
  };
}

// ─── Loopback allow-list (tests and the QA mock server only) ─────────

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * Parse `SOURCE_FETCH_ALLOWLIST`-style text into exact `host:port` entries. Only loopback
 * hosts are kept, so a typo can never open a private network range (Brief v1 change 22).
 * The caller decides whether to apply it (never in production).
 * @param {string|undefined|null} raw comma-separated, e.g. "127.0.0.1:4555,[::1]:4556"
 * @returns {Set<string>} normalised "host:port" entries
 */
export function parseLoopbackAllowList(raw) {
  const out = new Set();
  for (const entry of String(raw ?? "").split(",")) {
    const m = /^\s*\[?([^\]\s]+?)\]?:(\d{1,5})\s*$/.exec(entry);
    if (!m) continue;
    const host = m[1].toLowerCase();
    const port = Number(m[2]);
    if (!LOOPBACK_HOSTS.has(host) || port < 1 || port > 65535) continue;
    out.add(`${host}:${port}`);
  }
  return out;
}

function allowListed(url, allowList) {
  if (!allowList || allowList.size === 0) return null;
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  if (!allowList.has(`${host}:${port}`)) return null;
  const address = host === "localhost" ? "127.0.0.1" : host;
  return [{ address, family: net.isIP(address) || 4 }];
}

function parseAllowListedUrl(raw, allowList) {
  if (!allowList || allowList.size === 0) return null;
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    return null;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return null;
  const addresses = allowListed(url, allowList);
  if (!addresses) return null;
  url.hash = "";
  return { url, addresses };
}

// ─── Request ────────────────────────────────────────

/** Header names that survive a redirect to a different host. Everything else is dropped. */
const CROSS_HOST_SAFE_HEADERS = new Set(["accept", "accept-language"]);

function requestOnce(url, addresses, { deadline, maxBytes, method, headers, body, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error("aborted"), { code: "ABORT_ERR" }));
      return;
    }
    const lib = url.protocol === "https:" ? https : http;
    const remaining = Math.max(1, deadline - Date.now());
    // The vetted address is pinned through `lookup` (with an IP literal there is no lookup at all).
    // An allow-listed loopback address is only ever reached here when the caller passed it.
    const pinned = addresses.find((a) => !isPrivateAddress(a.address)) ? pinnedLookup(addresses) : loopbackLookup(addresses);
    const req = lib.request(
      url,
      { method, lookup: pinned, headers: { ...headers, "accept-encoding": "identity" }, timeout: remaining },
      (res) => {
        const status = res.statusCode || 0;
        const resHeaders = res.headers;
        if (status >= 300 && status < 400 && resHeaders.location) {
          res.resume();
          resolve({ status, headers: resHeaders, body: null });
          return;
        }
        const chunks = [];
        let size = 0;
        let overflowed = false;
        res.on("data", (chunk) => {
          if (overflowed) return;
          size += chunk.length;
          if (size > maxBytes) {
            overflowed = true;
            // Settle first, then tear down without an error, so nothing is left to emit unhandled.
            reject(new UrlGuardError("url_not_readable", "That page is too large to read.", "too_large"));
            res.destroy();
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve({ status, headers: resHeaders, body: Buffer.concat(chunks) }));
        res.on("error", reject);
      }
    );
    const onAbort = () => req.destroy(Object.assign(new Error("aborted"), { code: "ABORT_ERR" }));
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => req.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })), remaining);
    req.on("timeout", () => req.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
    req.on("error", (err) => reject(err));
    req.on("close", () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    });
    if (body !== undefined && body !== null) req.write(body);
    req.end();
  });
}

// Only reached for an explicit loopback allow-list entry (never in production; see fetcher.js).
function loopbackLookup(addresses) {
  return (hostname, options, callback) => {
    const cb = typeof options === "function" ? options : callback;
    const opts = typeof options === "object" && options ? options : {};
    const usable = addresses.filter((a) => LOOPBACK_HOSTS.has(a.address));
    if (usable.length === 0) {
      cb(Object.assign(new Error("no vetted address"), { code: "ENOTFOUND" }));
      return;
    }
    if (opts.all) cb(null, usable);
    else cb(null, usable[0].address, usable[0].family);
  };
}

function decodeBody(buffer, contentType) {
  const charset = (/charset=["']?([\w-]+)/i.exec(contentType || "") || [])[1];
  try {
    return new TextDecoder(charset || "utf-8").decode(buffer);
  } catch {
    return new TextDecoder("utf-8").decode(buffer);
  }
}

function lowerHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) if (v !== undefined && v !== null) out[k.toLowerCase()] = String(v);
  return out;
}

const TIMEOUT_MSG = "That website took too long to respond. Try again in a few minutes.";

/**
 * One guarded HTTP request (with up to 3 re-checked redirects). Non-2xx responses are
 * returned, not thrown, so each adapter maps status codes itself before parsing (ENG-21).
 * The content-type allow-list applies to 2xx responses only.
 * @param {string} raw absolute URL
 * @param {{
 *   method?: string, headers?: Record<string,string>, body?: string|Buffer, accept?: string,
 *   allowedTypes?: readonly string[], maxBytes?: number, timeoutMs?: number, signal?: AbortSignal,
 *   userAgent?: string, sameHostRedirectsOnly?: boolean, allowList?: Set<string>,
 *   lookup?: Function, transport?: Function
 * }} [options] `allowList` is a parsed loopback allow-list (callers pass it only outside
 *   production). `transport(url, addresses, opts)` and `lookup` are test seams.
 *   `sameHostRedirectsOnly` refuses any redirect off the first host (USAJOBS key safety).
 * @returns {Promise<{status:number, url:string, headers:Record<string,string|string[]>, contentType:string, text:string}>}
 * @throws {UrlGuardError} url_blocked | url_unreachable | url_not_readable
 */
export async function guardedRequest(raw, options = {}) {
  const {
    method = "GET", headers = {}, body, accept, allowedTypes = HTML_TYPES, maxBytes = MAX_BYTES,
    timeoutMs = FETCH_TIMEOUT_MS, signal, userAgent = "CareerPlansBot/1.0", sameHostRedirectsOnly = false,
    allowList, lookup, transport = requestOnce,
  } = options;
  const deadline = Date.now() + timeoutMs;
  let current = raw;
  let currentMethod = String(method).toUpperCase();
  let currentBody = body;
  let currentHeaders = lowerHeaders(headers);
  if (accept) currentHeaders.accept = accept;
  let firstHost = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new UrlGuardError("url_unreachable", TIMEOUT_MSG, "timeout");
    const pinned = parseAllowListedUrl(current, allowList) ?? (await assertPublicUrl(current, { lookup, timeoutMs: Math.min(DNS_TIMEOUT_MS, remaining) }));
    const { url, addresses } = pinned;
    if (firstHost === null) firstHost = url.host;
    if (Date.now() >= deadline) throw new UrlGuardError("url_unreachable", TIMEOUT_MSG, "timeout");

    const sendHeaders = { "user-agent": userAgent, ...currentHeaders };
    if (currentBody !== undefined && currentBody !== null && !sendHeaders["content-length"]) {
      sendHeaders["content-length"] = String(Buffer.byteLength(currentBody));
    }
    let res;
    try {
      res = await transport(url, addresses, { deadline, maxBytes, method: currentMethod, headers: sendHeaders, body: currentBody, signal });
    } catch (err) {
      if (err instanceof UrlGuardError) throw err;
      if (err?.code === "ABORT_ERR" || signal?.aborted) throw new UrlGuardError("url_unreachable", TIMEOUT_MSG, "aborted");
      const timedOut = err?.code === "ETIMEDOUT" || err?.code === "ESOCKETTIMEDOUT";
      throw new UrlGuardError(
        "url_unreachable",
        timedOut ? TIMEOUT_MSG : "We couldn't reach that website. Check the link and try again.",
        timedOut ? "timeout" : err?.code || "network"
      );
    }

    if (res.status >= 300 && res.status < 400 && res.headers?.location) {
      let next;
      try {
        next = new URL(res.headers.location, url);
      } catch {
        throw new UrlGuardError("url_unreachable", "That link redirects somewhere we can't follow.", "redirect_bad_location");
      }
      const schemeChanged = next.protocol !== url.protocol;
      if (sameHostRedirectsOnly && (next.host !== firstHost || schemeChanged)) {
        throw new UrlGuardError("url_blocked", "That link redirects to another website, so we stopped.", "redirect_off_host");
      }
      const hasCustom = Object.keys(currentHeaders).some((k) => !CROSS_HOST_SAFE_HEADERS.has(k));
      if (url.protocol === "https:" && next.protocol === "http:" && hasCustom) {
        // Never downgrade a request that carries custom headers (an API key) to cleartext (R2-21).
        throw new UrlGuardError("url_blocked", "That link redirects to an insecure address, so we stopped.", "redirect_downgrade");
      }
      if (next.host !== url.host || schemeChanged) {
        // Credentials, cookies and custom headers (API keys, a contact UA) never follow a host or scheme change.
        const kept = {};
        for (const [k, v] of Object.entries(currentHeaders)) if (CROSS_HOST_SAFE_HEADERS.has(k)) kept[k] = v;
        currentHeaders = kept;
      }
      if (res.status === 301 || res.status === 302 || res.status === 303) {
        if (currentMethod !== "GET" && currentMethod !== "HEAD") currentMethod = "GET";
        currentBody = undefined;
        delete currentHeaders["content-type"];
        delete currentHeaders["content-length"];
      }
      current = next.href;
      continue;
    }

    const contentType = String(res.headers?.["content-type"] || "").toLowerCase();
    if (res.status >= 200 && res.status < 300 && !allowedTypes.some((t) => contentType.startsWith(t))) {
      throw new UrlGuardError("url_not_readable", "That link isn't a page we can read.", contentType ? "content_type" : "no_content_type");
    }
    return { status: res.status, url: url.href, headers: res.headers || {}, contentType, text: decodeBody(res.body || Buffer.alloc(0), contentType) };
  }
  throw new UrlGuardError("url_unreachable", "That link redirects too many times. Open it in your browser and paste the final address.", "too_many_redirects");
}
