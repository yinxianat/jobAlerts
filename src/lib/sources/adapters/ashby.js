/**
 * Ashby job boards. Endpoint verified 2026-11-27 (plain GET, ENG-21 table):
 * `GET https://api.ashbyhq.com/posting-api/job-board/{name}?includeCompensation=true` →
 * `{apiVersion, jobs:[…]}`, no paging. A bad name → 404 **text/plain** "Not Found", so the
 * status is mapped before parsing. Jobs with `isListed:false` are dropped (Brief v1 change 23).
 */
import { politeFetch } from "../fetcher.js";
import { SourceError } from "../errors.js";
import { cleanPlainText, htmlToText } from "../../extract.js";
import { assertOkStatus, assertPlatformKey, finishJob, firstSegment, isValidPlatformKey, nameFromKey, parseDate, parseJson, postingUrl, salaryInt, tryUrl, uniqueJobs, workplaceFrom } from "./common.js";

export const platform = "ASHBY";
const API = "https://api.ashbyhq.com/posting-api/job-board/";

/**
 * @param {string} raw
 * @returns {{platformKey:string}|null}
 */
export function matchUrl(raw) {
  const u = tryUrl(raw);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  let key = null;
  if (host === "jobs.ashbyhq.com") key = firstSegment(u);
  else if (host === "api.ashbyhq.com") {
    const m = /^\/posting-api\/job-board\/([^/]+)/.exec(u.pathname);
    key = m ? decodeURIComponent(m[1]) : null;
  }
  return isValidPlatformKey(key) ? { platformKey: key } : null;
}

/** @param {string} platformKey @returns {string} */
export function canonicalUrl(platformKey) {
  return `https://jobs.ashbyhq.com/${encodeURIComponent(platformKey)}`;
}

function salaryOf(comp) {
  if (!comp || typeof comp !== "object") return {};
  const components = [
    ...(Array.isArray(comp.summaryComponents) ? comp.summaryComponents : []),
    ...(Array.isArray(comp.compensationTiers) ? comp.compensationTiers.flatMap((t) => (Array.isArray(t?.components) ? t.components : [])) : []),
  ];
  const s = components.find((x) => x?.compensationType === "Salary" && (x.minValue || x.maxValue));
  if (!s) return {};
  const interval = String(s.interval ?? "").toUpperCase();
  const period = interval.includes("YEAR") ? "YEAR" : interval.includes("HOUR") ? "HOUR" : interval.includes("MONTH") ? "MONTH" : interval || null;
  return { salaryMin: salaryInt(s.minValue), salaryMax: salaryInt(s.maxValue), salaryPeriod: period };
}

/**
 * @param {{platformKey:string}} source
 * @param {{signal?:AbortSignal, fetcher?:Function}} [options]
 * @returns {Promise<{jobs:object[], complete:boolean, totalCount:number, companyName:string}>}
 * @throws {SourceError}
 */
export async function fetchJobs({ platformKey }, { signal, fetcher = politeFetch } = {}) {
  const key = assertPlatformKey(platformKey);
  const res = await fetcher(`${API}${encodeURIComponent(key)}?includeCompensation=true`, { signal, accept: "json" });
  assertOkStatus(res);
  const body = parseJson(res.text, res.status);
  if (!body || !Array.isArray(body.jobs)) throw new SourceError("parse_error", { httpStatus: res.status, detail: "jobs_not_array" });
  const jobs = uniqueJobs(
    body.jobs
      .filter((j) => j && typeof j === "object" && j.isListed !== false)
      .map((j) => {
        const id = typeof j.id === "string" ? j.id : null;
        if (!id) return null;
        const secondary = Array.isArray(j.secondaryLocations) ? j.secondaryLocations.map((l) => l?.location).filter(Boolean) : [];
        const locs = [j.location, ...secondary].filter(Boolean);
        return finishJob({
          externalId: id,
          title: j.title,
          url: postingUrl(j.jobUrl, `${canonicalUrl(key)}/${encodeURIComponent(id)}`),
          locationText: locs.join("; "),
          locations: locs.map((name) => ({ name: String(name).slice(0, 200) })),
          workplace: workplaceFrom({ type: j.workplaceType, remote: j.isRemote, text: j.location }),
          department: j.department ?? j.team ?? null,
          descriptionText: cleanPlainText(j.descriptionPlain ?? "") || htmlToText(j.descriptionHtml ?? ""),
          ...salaryOf(j.compensation),
          postedAt: parseDate(j.publishedAt),
        });
      })
  );
  return { jobs, complete: true, totalCount: jobs.length, companyName: nameFromKey(key) };
}
