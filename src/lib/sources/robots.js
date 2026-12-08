/**
 * robots.txt for generic careers pages (V1-24, SEC-P2-11, ENG-P2-15).
 * - Fetched through `politeFetch` only, asking for same-host redirects only. A robots file that
 *   redirects to another host is treated as "no robots file" (allow), as is any 4xx except 429.
 * - A 429/5xx or a network failure is a transient error: the page is **not** fetched and the
 *   check fails retryably (we never read a page whose robots rules we couldn't learn).
 * - Cached in-process for 24 h per origin; a cold worker re-fetches it, which is acceptable.
 * - Checked before the first fetch of a generic page, including in the probe. A disallow maps
 *   to `blocked` ("The site blocked our check.").
 * Parsing follows RFC 9309: the group for our product token, else `*`; the longest matching
 * rule wins, Allow beats Disallow on a tie; `*` and a trailing `$` are supported.
 */
import { politeFetch } from "./fetcher.js";
import { SourceError } from "./errors.js";

/** Our product token in robots.txt groups (the UA is `CareerPlansBot/1.0 (+…)`). */
export const ROBOTS_AGENT = "careerplansbot";
export const ROBOTS_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ROBOTS_CHARS = 512 * 1024; // RFC 9309 asks parsers to read at least 500 KiB
const MAX_ORIGINS = 1000;

/** origin → {rules: {allow:boolean, pattern:string}[] | null, expiresAt:number} */
const cache = new Map();

/**
 * Parse robots.txt into the rules that apply to us. Pure.
 * @param {string} text
 * @param {string} [agent]
 * @returns {{allow:boolean, pattern:string}[]}
 */
export function parseRobots(text, agent = ROBOTS_AGENT) {
  const groups = []; // {agents:string[], rules:[]}
  let current = null;
  let lastWasAgent = false;
  for (const rawLine of String(text ?? "").slice(0, MAX_ROBOTS_CHARS).split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if (key === "allow" || key === "disallow") {
      lastWasAgent = false;
      if (!current) continue;
      if (key === "disallow" && value === "") continue; // "Disallow:" with no path allows everything
      current.rules.push({ allow: key === "allow", pattern: value });
    } else {
      lastWasAgent = false; // sitemap, crawl-delay, …: don't end the group
    }
  }
  const token = agent.toLowerCase();
  const mine = groups.filter((g) => g.agents.some((a) => a.replace(/\/.*$/, "") === token));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  return chosen.flatMap((g) => g.rules);
}

function patternRegex(pattern) {
  const anchored = pattern.endsWith("$");
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

/**
 * Whether a path (+ query) is allowed by these rules. Pure.
 * @param {{allow:boolean, pattern:string}[]|null} rules null = no robots file
 * @param {string} pathAndQuery
 * @returns {boolean}
 */
export function isAllowedByRules(rules, pathAndQuery) {
  if (!rules?.length) return true;
  let best = null;
  for (const r of rules) {
    if (!r.pattern.startsWith("/") && !r.pattern.startsWith("*")) continue;
    let re;
    try {
      re = patternRegex(r.pattern);
    } catch {
      continue;
    }
    if (!re.test(pathAndQuery)) continue;
    const len = r.pattern.length;
    if (!best || len > best.len || (len === best.len && r.allow && !best.allow)) best = { len, allow: r.allow };
  }
  return best ? best.allow : true;
}

function remember(origin, rules, now) {
  if (cache.size >= MAX_ORIGINS && !cache.has(origin)) cache.delete(cache.keys().next().value);
  cache.set(origin, { rules, expiresAt: now + ROBOTS_TTL_MS });
  return rules;
}

/**
 * The robots rules for a URL's origin, fetched at most once per 24 h.
 * @param {URL} u
 * @param {{signal?:AbortSignal, fetcher?:Function, now?:number}} options
 * @returns {Promise<{allow:boolean, pattern:string}[]|null>}
 * @throws {SourceError} transient errors (timeout, network, server_error, rate_limited) and url_blocked
 */
async function rulesFor(u, { signal, fetcher, now }) {
  const origin = u.origin;
  const hit = cache.get(origin);
  if (hit && hit.expiresAt > now) return hit.rules;
  let res;
  try {
    res = await fetcher(`${origin}/robots.txt`, { signal, accept: "html", sameHostRedirectsOnly: true });
  } catch (err) {
    // An off-host redirect, or a robots file served as a type we don't read, is "no robots file".
    if (err instanceof SourceError && (err.detail === "redirect_off_host" || err.detail === "content_type" || err.detail === "no_content_type")) return remember(origin, null, now);
    throw err;
  }
  let finalHost = null;
  try {
    finalHost = new URL(res.url).host;
  } catch {
    finalHost = u.host;
  }
  // Belt and braces until politeFetch honours sameHostRedirectsOnly for every host.
  if (finalHost !== u.host) return remember(origin, null, now);
  if (res.status === 429) throw new SourceError("rate_limited", { httpStatus: 429, detail: "robots_429" });
  if (res.status >= 500) throw new SourceError("server_error", { httpStatus: res.status, detail: `robots_${res.status}` });
  if (res.status >= 200 && res.status < 300) return remember(origin, parseRobots(res.text), now);
  return remember(origin, null, now); // 3xx without a location, 4xx: no rules
}

/**
 * Throw `blocked` unless robots.txt lets us fetch this URL. Call before the first fetch of a
 * generic page (check and probe alike).
 * @param {string} url
 * @param {{signal?:AbortSignal, fetcher?:Function, now?:number}} [options]
 * @returns {Promise<void>}
 * @throws {SourceError} blocked (robots_disallow), or a transient fetch error
 */
export async function assertRobotsAllowed(url, { signal, fetcher = politeFetch, now = Date.now() } = {}) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new SourceError("url_blocked", { detail: "bad_url" });
  }
  const rules = await rulesFor(u, { signal, fetcher, now });
  if (!isAllowedByRules(rules, `${u.pathname}${u.search}`)) throw new SourceError("blocked", { detail: "robots_disallow" });
}

/** Test seam: forget every cached robots file. */
export function _resetRobotsCache() {
  cache.clear();
}
