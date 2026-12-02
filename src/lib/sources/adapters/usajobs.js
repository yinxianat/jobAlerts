/**
 * USAJOBS (federal agencies; one "company" = one agency code).
 * - Search: `GET https://data.usajobs.gov/api/search?Organization={code}&ResultsPerPage=500&Page=n`
 *   with `Authorization-Key` and `User-Agent: <registered email>`. Verified 2026-11-27 only that
 *   the endpoint is live (401 problem+json without a key). **The response shape below is from
 *   the vendor docs and is unverified**: re-check with the owner's key on build day.
 * - Agency codes are validated against the public codelist
 *   `GET https://data.usajobs.gov/api/codelist/agencysubelements` (verified 2026-11-27:
 *   `{CodeList:[{ValidValue:[{Code, Value, ParentCode, Acronym, IsDisabled}]}]}`).
 * The key and email are sent only to data.usajobs.gov, which may never redirect off-host
 * (politeFetch enforces both; Brief v1 change 20).
 */
import { politeFetch } from "../fetcher.js";
import { SourceError } from "../errors.js";
import { cleanPlainText } from "../../extract.js";
import { PAGE_BUDGET, nextPageFits, assertOkStatus, assertPlatformKey, finishJob, parseDate, parseJson, postingUrl, salaryInt, tryUrl, uniqueJobs, workplaceFrom } from "./common.js";

export const platform = "USAJOBS";
export const PAGE_SIZE = 500;
const API = "https://data.usajobs.gov/api/search";
const CODELIST = "https://data.usajobs.gov/api/codelist/agencysubelements";
const AGENCY_CODE = /^[A-Z0-9]{2,8}$/;

/**
 * Accepts `www.usajobs.gov/search/results/?a=<code>` (any case), the API search URL, or a bare
 * agency code such as "AF00".
 * @param {string} raw
 * @returns {{platformKey:string}|null}
 */
export function matchUrl(raw) {
  const text = String(raw ?? "").trim();
  // A bare code must look like one ("AF00", "HE38"): letters then at least one digit, so a
  // typed company name is never mistaken for an agency.
  if (/^[A-Za-z]{2}[A-Za-z0-9]{0,6}$/.test(text) && /\d/.test(text)) return { platformKey: text.toUpperCase() };
  const u = tryUrl(text);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  let code = null;
  if (host === "www.usajobs.gov" || host === "usajobs.gov") {
    for (const [k, v] of u.searchParams) if (k.toLowerCase() === "a") code = v;
  } else if (host === "data.usajobs.gov") {
    for (const [k, v] of u.searchParams) if (k.toLowerCase() === "organization") code = v;
  }
  code = code ? code.trim().toUpperCase() : null;
  return code && AGENCY_CODE.test(code) ? { platformKey: code } : null;
}

/** @param {string} platformKey @returns {string} */
export function canonicalUrl(platformKey) {
  return `https://www.usajobs.gov/search/results/?a=${encodeURIComponent(platformKey)}`;
}

function credentials() {
  const key = (process.env.USAJOBS_API_KEY ?? "").trim();
  const email = (process.env.USAJOBS_USER_AGENT_EMAIL ?? "").trim();
  if (!key || !email) throw new SourceError("not_configured", { detail: "usajobs_env_missing" });
  return { key, email };
}

/**
 * Look up an agency code in the public codelist.
 * @param {string} code
 * @param {{signal?:AbortSignal, fetcher?:Function}} [options]
 * @returns {Promise<{code:string, name:string}|null>} null when unknown or disabled
 * @throws {SourceError} when the codelist cannot be read
 */
export async function lookupAgency(code, { signal, fetcher = politeFetch } = {}) {
  const res = await fetcher(CODELIST, { signal, accept: "json" });
  assertOkStatus(res);
  const body = parseJson(res.text, res.status);
  const values = body?.CodeList?.[0]?.ValidValue;
  if (!Array.isArray(values)) throw new SourceError("parse_error", { httpStatus: res.status, detail: "codelist_shape" });
  const hit = values.find((v) => String(v?.Code ?? "").toUpperCase() === code.toUpperCase());
  if (!hit || String(hit.IsDisabled ?? "No").toLowerCase() === "yes") return null;
  return { code: String(hit.Code), name: String(hit.Value ?? hit.Code).slice(0, 120) };
}

const PERIODS = { PA: "YEAR", PH: "HOUR", PM: "MONTH", PW: "WEEK", PD: "DAY", BW: "BIWEEKLY" };

function mapItem(item, code) {
  const d = item?.MatchedObjectDescriptor;
  if (!d || typeof d !== "object") return null;
  const id = String(item.MatchedObjectId ?? d.PositionID ?? "");
  if (!id) return null;
  const pay = Array.isArray(d.PositionRemuneration) ? d.PositionRemuneration[0] : null;
  const details = d.UserArea?.Details ?? {};
  const locs = Array.isArray(d.PositionLocation) ? d.PositionLocation : [];
  const remote = String(details.RemoteIndicator ?? "").toLowerCase() === "true" || details.RemoteIndicator === true;
  const duties = Array.isArray(details.MajorDuties) ? details.MajorDuties.join("\n") : "";
  return finishJob({
    externalId: id,
    title: d.PositionTitle,
    url: postingUrl(d.PositionURI, `https://www.usajobs.gov/job/${encodeURIComponent(id)}`),
    locationText: d.PositionLocationDisplay ?? locs.map((l) => l?.LocationName).filter(Boolean).join("; "),
    locations: locs.slice(0, 20).map((l) => ({ city: l?.CityName ?? null, state: l?.CountrySubDivisionCode ?? null, country: l?.CountryCode ?? null })),
    workplace: remote ? "REMOTE" : workplaceFrom({ text: d.PositionLocationDisplay }),
    department: d.SubAgency ?? d.OrganizationName ?? d.DepartmentName ?? code,
    descriptionText: cleanPlainText([details.JobSummary, duties, d.QualificationSummary].filter(Boolean).join("\n\n")),
    salaryMin: pay ? salaryInt(pay.MinimumRange) : null,
    salaryMax: pay ? salaryInt(pay.MaximumRange) : null,
    salaryPeriod: pay ? PERIODS[pay.RateIntervalCode] ?? pay.Description ?? null : null,
    postedAt: parseDate(d.PublicationStartDate),
  });
}

/**
 * @param {{platformKey:string}} source
 * @param {{signal?:AbortSignal, fetcher?:Function, firstPageOnly?:boolean, pageBudget?:number}} [options]
 * `deadlineAt` (epoch ms) ends paging early with complete:false (R2-25).
 * @returns {Promise<{jobs:object[], complete:boolean, totalCount:number|null, companyName:string|null}>}
 * @throws {SourceError}
 */
export async function fetchJobs({ platformKey }, { signal, fetcher = politeFetch, firstPageOnly = false, pageBudget = PAGE_BUDGET, deadlineAt } = {}) {
  const code = assertPlatformKey(platformKey);
  const { key, email } = credentials();
  const jobs = [];
  let total = null;
  let companyName = null;
  const pages = firstPageOnly ? 1 : pageBudget;
  for (let page = 1; page <= pages; page++) {
    // Stop early, as an incomplete result, when another page would not fit the deadline.
    if (page > 1 && !nextPageFits(deadlineAt)) break;
    const res = await fetcher(`${API}?Organization=${encodeURIComponent(code)}&ResultsPerPage=${PAGE_SIZE}&Page=${page}`, {
      signal,
      accept: "json",
      headers: { "Authorization-Key": key, "User-Agent": email },
    });
    // 401 with a key set means the key or email is wrong: an operator problem, not the agency's.
    if (res.status === 401) throw new SourceError("not_configured", { httpStatus: 401, detail: "usajobs_key_rejected" });
    assertOkStatus(res);
    const body = parseJson(res.text, res.status);
    const result = body?.SearchResult;
    if (!result || !Array.isArray(result.SearchResultItems)) throw new SourceError("parse_error", { httpStatus: res.status, detail: "search_result_shape" });
    const all = Number(result.SearchResultCountAll);
    if (Number.isFinite(all)) total = all;
    for (const item of result.SearchResultItems) {
      const job = mapItem(item, code);
      companyName ??= item?.MatchedObjectDescriptor?.OrganizationName ?? null;
      jobs.push(job);
    }
    const seen = (page - 1) * PAGE_SIZE + result.SearchResultItems.length;
    if (result.SearchResultItems.length < PAGE_SIZE || (total !== null && seen >= total)) {
      return { jobs: uniqueJobs(jobs), complete: true, totalCount: total ?? jobs.length, companyName };
    }
  }
  return { jobs: uniqueJobs(jobs), complete: false, totalCount: total, companyName };
}
