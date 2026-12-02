/**
 * SmartRecruiters postings. Endpoint verified 2026-11-27 (plain GET, ENG-10/ENG-21 table):
 * `GET https://api.smartrecruiters.com/v1/companies/{id}/postings?limit=100&offset=n` →
 * `{offset, limit, totalFound, content:[…]}`; `limit` is capped at 100. An unknown company
 * answers **200 with an empty list**, so the probe treats `totalFound === 0` as
 * `not_found_or_empty`. List items carry no description or public URL: the URL is built as
 * `https://jobs.smartrecruiters.com/{id}/{postingId}` and `descriptionText` is null in phase 1.
 */
import { politeFetch } from "../fetcher.js";
import { SourceError } from "../errors.js";
import { PAGE_BUDGET, nextPageFits, assertOkStatus, assertPlatformKey, finishJob, firstSegment, isValidPlatformKey, nameFromKey, parseDate, parseJson, tryUrl, uniqueJobs, workplaceFrom } from "./common.js";

export const platform = "SMARTRECRUITERS";
export const PAGE_SIZE = 100;
const API = "https://api.smartrecruiters.com/v1/companies/";

/**
 * @param {string} raw
 * @returns {{platformKey:string}|null}
 */
export function matchUrl(raw) {
  const u = tryUrl(raw);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  let key = null;
  if (host === "jobs.smartrecruiters.com" || host === "careers.smartrecruiters.com") key = firstSegment(u);
  else if (host === "api.smartrecruiters.com") {
    const m = /^\/v1\/companies\/([^/]+)/.exec(u.pathname);
    key = m ? decodeURIComponent(m[1]) : null;
  }
  return isValidPlatformKey(key) ? { platformKey: key } : null;
}

/** @param {string} platformKey @returns {string} */
export function canonicalUrl(platformKey) {
  return `https://careers.smartrecruiters.com/${encodeURIComponent(platformKey)}`;
}

function mapJob(j, key) {
  if (!j || typeof j !== "object" || j.id === undefined) return null;
  const id = String(j.id);
  const loc = j.location ?? {};
  const locationText = loc.fullLocation ?? [loc.city, loc.region, loc.country].filter(Boolean).join(", ");
  return finishJob({
    externalId: id,
    title: j.name,
    url: `https://jobs.smartrecruiters.com/${encodeURIComponent(key)}/${encodeURIComponent(id)}`,
    locationText,
    locations: [{ city: loc.city ?? null, state: loc.region ?? null, country: loc.country ?? null }],
    workplace: workplaceFrom({ remote: loc.remote, hybrid: loc.hybrid, text: locationText }),
    department: j.department?.label ?? j.function?.label ?? null,
    descriptionText: null,
    postedAt: parseDate(j.releasedDate),
  });
}

/**
 * @param {{platformKey:string}} source
 * @param {{signal?:AbortSignal, fetcher?:Function, firstPageOnly?:boolean, pageBudget?:number}} [options]
 * `deadlineAt` (epoch ms) ends paging early with complete:false (R2-25).
 * @returns {Promise<{jobs:object[], complete:boolean, totalCount:number, companyName:string}>}
 * @throws {SourceError}
 */
export async function fetchJobs({ platformKey }, { signal, fetcher = politeFetch, firstPageOnly = false, pageBudget = PAGE_BUDGET, deadlineAt } = {}) {
  const key = assertPlatformKey(platformKey);
  const jobs = [];
  let total = null;
  let companyName = null;
  const pages = firstPageOnly ? 1 : pageBudget;
  for (let page = 0; page < pages; page++) {
    // Stop early, as an incomplete result, when another page would not fit the deadline.
    if (page > 0 && !nextPageFits(deadlineAt)) break;
    const offset = page * PAGE_SIZE;
    const res = await fetcher(`${API}${encodeURIComponent(key)}/postings?limit=${PAGE_SIZE}&offset=${offset}`, { signal, accept: "json" });
    assertOkStatus(res);
    const body = parseJson(res.text, res.status);
    if (!body || !Array.isArray(body.content)) throw new SourceError("parse_error", { httpStatus: res.status, detail: "content_not_array" });
    const found = Number(body.totalFound);
    if (Number.isFinite(found)) total = found;
    companyName ??= body.content.find((j) => typeof j?.company?.name === "string")?.company.name ?? null;
    for (const j of body.content) jobs.push(mapJob(j, key));
    const reachedEnd = body.content.length === 0 || (total !== null ? offset + body.content.length >= total : body.content.length < PAGE_SIZE);
    if (reachedEnd) return { jobs: uniqueJobs(jobs), complete: true, totalCount: total ?? jobs.length, companyName: companyName ?? nameFromKey(key) };
  }
  return { jobs: uniqueJobs(jobs), complete: firstPageOnly && total !== null && jobs.length >= total, totalCount: total, companyName: companyName ?? nameFromKey(key) };
}
