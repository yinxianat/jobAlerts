/**
 * Lever postings. Endpoint verified 2026-11-27 (plain GET, ENG-21 table):
 * `GET https://api.lever.co/v0/postings/{company}?mode=json&limit=100&skip=n` → a JSON array; no
 * total count, so pages continue until one is shorter than `limit`. EU boards
 * (`jobs.eu.lever.co`) use `api.eu.lever.co`. A bad company → 404 `{ok:false}`.
 */
import { politeFetch } from "../fetcher.js";
import { SourceError } from "../errors.js";
import { cleanPlainText, htmlToText } from "../../extract.js";
import { PAGE_BUDGET, nextPageFits, assertOkStatus, assertPlatformKey, finishJob, firstSegment, isValidPlatformKey, nameFromKey, parseDate, parseJson, postingUrl, salaryInt, tryUrl, uniqueJobs, workplaceFrom } from "./common.js";

export const platform = "LEVER";
export const PAGE_SIZE = 100;
const API = { us: "https://api.lever.co/v0/postings/", eu: "https://api.eu.lever.co/v0/postings/" };
const BOARD = { us: "https://jobs.lever.co/", eu: "https://jobs.eu.lever.co/" };

function regionOf(raw) {
  const host = tryUrl(raw ?? "")?.hostname.toLowerCase() ?? "";
  return host === "jobs.eu.lever.co" || host === "api.eu.lever.co" ? "eu" : "us";
}

/**
 * @param {string} raw
 * @returns {{platformKey:string}|null}
 */
export function matchUrl(raw) {
  const u = tryUrl(raw);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  let key = null;
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") key = firstSegment(u);
  else if (host === "api.lever.co" || host === "api.eu.lever.co") {
    const m = /^\/v0\/postings\/([^/]+)/.exec(u.pathname);
    key = m ? decodeURIComponent(m[1]) : null;
  }
  return isValidPlatformKey(key) ? { platformKey: key } : null;
}

/** @param {string} platformKey @param {string} [url] the pasted or stored URL (decides the region) @returns {string} */
export function canonicalUrl(platformKey, url) {
  return `${BOARD[regionOf(url)]}${encodeURIComponent(platformKey)}`;
}

function description(j) {
  const parts = [cleanPlainText(j.descriptionPlain ?? "") || htmlToText(j.description ?? "")];
  for (const list of Array.isArray(j.lists) ? j.lists : []) {
    const body = htmlToText(list?.content ?? "");
    if (list?.text || body) parts.push(`${list?.text ?? ""}\n${body}`.trim());
  }
  parts.push(cleanPlainText(j.additionalPlain ?? ""));
  return parts.filter(Boolean).join("\n\n").slice(0, 30_000);
}

function mapJob(j, key, url) {
  if (!j || typeof j !== "object" || typeof j.id !== "string") return null;
  const cat = j.categories ?? {};
  const salary = j.salaryRange ?? null;
  return finishJob({
    externalId: j.id,
    title: j.text,
    url: postingUrl(j.hostedUrl, `${canonicalUrl(key, url)}/${encodeURIComponent(j.id)}`),
    locationText: cat.location ?? (Array.isArray(cat.allLocations) ? cat.allLocations.join("; ") : null),
    locations: Array.isArray(cat.allLocations) ? cat.allLocations.map((name) => ({ name: String(name).slice(0, 200) })) : null,
    workplace: workplaceFrom({ type: j.workplaceType, text: cat.location }),
    department: cat.team ?? cat.department ?? null,
    descriptionText: description(j),
    salaryMin: salary ? salaryInt(salary.min) : null,
    salaryMax: salary ? salaryInt(salary.max) : null,
    salaryPeriod: salary?.interval ?? null,
    postedAt: parseDate(j.createdAt),
  });
}

/**
 * @param {{platformKey:string, url?:string}} source
 * @param {{signal?:AbortSignal, fetcher?:Function, firstPageOnly?:boolean, pageBudget?:number}} [options]
 * `deadlineAt` (epoch ms) ends paging early with complete:false (R2-25).
 * @returns {Promise<{jobs:object[], complete:boolean, totalCount:number|null, companyName:string}>}
 * @throws {SourceError}
 */
export async function fetchJobs({ platformKey, url }, { signal, fetcher = politeFetch, firstPageOnly = false, pageBudget = PAGE_BUDGET, deadlineAt } = {}) {
  const key = assertPlatformKey(platformKey);
  const base = `${API[regionOf(url)]}${encodeURIComponent(key)}?mode=json&limit=${PAGE_SIZE}`;
  const jobs = [];
  const pages = firstPageOnly ? 1 : pageBudget;
  for (let page = 0; page < pages; page++) {
    // Stop early, as an incomplete result, when another page would not fit the deadline.
    if (page > 0 && !nextPageFits(deadlineAt)) break;
    const res = await fetcher(`${base}&skip=${page * PAGE_SIZE}`, { signal, accept: "json" });
    assertOkStatus(res);
    const body = parseJson(res.text, res.status);
    if (body && !Array.isArray(body) && body.ok === false) throw new SourceError("not_found", { httpStatus: res.status, detail: "ok_false" });
    if (!Array.isArray(body)) throw new SourceError("parse_error", { httpStatus: res.status, detail: "not_array" });
    for (const j of body) jobs.push(mapJob(j, key, url));
    if (body.length < PAGE_SIZE) return { jobs: uniqueJobs(jobs), complete: true, totalCount: firstPageOnly ? null : jobs.length, companyName: nameFromKey(key) };
  }
  return { jobs: uniqueJobs(jobs), complete: false, totalCount: null, companyName: nameFromKey(key) };
}
