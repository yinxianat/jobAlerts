/**
 * Workable job boards (V1-23, ENG-P2-12). Endpoint re-verified 2026-12-03 (one plain GET):
 * `GET https://apply.workable.com/api/v1/widget/accounts/{key}?details=true` → 200 JSON
 * `{name, description, jobs:[{title, shortcode, url, shortlink, application_url, department,
 * employment_type, telecommuting, city, state, country, locations[], published_on, created_at,
 * description(HTML), …}]}`, every job in one response (no paging). An unknown account → 404
 * **text/plain** "Not Found", so the status is mapped before parsing. The v3 POST (token paging,
 * no descriptions) is the fallback only if v1 is ever found truncated.
 */
import { politeFetch } from "../fetcher.js";
import { SourceError } from "../errors.js";
import { htmlToText } from "../../extract.js";
import { assertOkStatus, finishJob, parseDate, parseJson, postingUrl, tryUrl, uniqueJobs, workplaceFrom } from "./common.js";

export const platform = "WORKABLE";
const API = "https://apply.workable.com/api/v1/widget/accounts/";
/** Workable account slugs: no dots, unlike the generic platformKey pattern (ENG-P2-12). */
export const WORKABLE_KEY_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
// First path segments on apply.workable.com and subdomains of workable.com that are not accounts.
const RESERVED = new Set(["api", "j", "www", "apply", "jobs", "help", "resources", "careers", "app", "my", "signup", "login", "blog", "developers", "status", "workable", "static", "assets"]);

function validKey(key) {
  return typeof key === "string" && WORKABLE_KEY_PATTERN.test(key) && !RESERVED.has(key.toLowerCase());
}

/**
 * `apply.workable.com/{key}` (incl. `/{key}/j/{shortcode}`), the widget API URL, and the legacy
 * `{key}.workable.com`.
 * @param {string} raw
 * @returns {{platformKey:string}|null}
 */
export function matchUrl(raw) {
  const u = tryUrl(raw);
  if (!u || (u.protocol !== "https:" && u.protocol !== "http:")) return null;
  const host = u.hostname.toLowerCase();
  let key = null;
  if (host === "apply.workable.com") {
    const m = /^\/api\/v1\/widget\/accounts\/([^/]+)/.exec(u.pathname);
    if (m) key = decodeSafe(m[1]);
    else key = decodeSafe(u.pathname.split("/").filter(Boolean)[0] ?? "");
  } else {
    const m = /^([a-z0-9_-]{1,100})\.workable\.com$/.exec(host);
    if (m) key = m[1];
  }
  return validKey(key) ? { platformKey: key } : null;
}

function decodeSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** @param {string} platformKey @returns {string} the board page stored as the source URL */
export function canonicalUrl(platformKey) {
  return `https://apply.workable.com/${encodeURIComponent(platformKey)}/`;
}

function locationsOf(j) {
  const list = Array.isArray(j.locations) ? j.locations.filter((l) => l && typeof l === "object" && l.hidden !== true) : [];
  const names = list.map((l) => [l.city, l.region, l.country].filter((x) => typeof x === "string" && x.trim()).join(", ")).filter(Boolean);
  if (!names.length) {
    const one = [j.city, j.state, j.country].filter((x) => typeof x === "string" && x.trim()).join(", ");
    if (one) names.push(one);
  }
  return [...new Set(names)];
}

/**
 * @param {{platformKey:string}} source
 * @param {{signal?:AbortSignal, fetcher?:Function}} [options]
 * @returns {Promise<{jobs:object[], complete:boolean, totalCount:number, companyName:string|null}>}
 * @throws {SourceError}
 */
export async function fetchJobs({ platformKey }, { signal, fetcher = politeFetch } = {}) {
  if (!validKey(platformKey)) throw new SourceError("not_found", { detail: "invalid_platform_key" });
  const key = platformKey;
  const res = await fetcher(`${API}${encodeURIComponent(key)}?details=true`, { signal, accept: "json" });
  assertOkStatus(res); // the 404 is text/plain: never parse it
  const body = parseJson(res.text, res.status);
  if (!body || typeof body !== "object" || !Array.isArray(body.jobs)) throw new SourceError("parse_error", { httpStatus: res.status, detail: "jobs_not_array" });
  const jobs = uniqueJobs(
    body.jobs.map((j) => {
      if (!j || typeof j !== "object" || typeof j.shortcode !== "string" || !j.shortcode) return null;
      const shortcode = j.shortcode;
      const locs = locationsOf(j);
      const locationText = locs.join("; ");
      return finishJob({
        externalId: shortcode,
        title: j.title,
        url: postingUrl(j.shortlink, postingUrl(j.url, `https://apply.workable.com/j/${encodeURIComponent(shortcode)}`)),
        locationText,
        locations: locs.map((name) => ({ name: name.slice(0, 200) })),
        workplace: workplaceFrom({ remote: j.telecommuting === true, text: locationText }),
        department: typeof j.department === "string" ? j.department : null,
        descriptionText: htmlToText(typeof j.description === "string" ? j.description : ""),
        postedAt: parseDate(j.published_on ?? j.created_at),
      });
    })
  );
  const companyName = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 120) : null;
  return { jobs, complete: true, totalCount: jobs.length, companyName };
}
