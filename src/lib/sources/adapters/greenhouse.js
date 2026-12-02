/**
 * Greenhouse job boards. Endpoint verified 2026-11-27 (plain GET, ENG-21 table):
 * `GET https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true` → `{jobs:[…], meta:{total}}`,
 * all jobs in one response (no paging), `content` is entity-encoded HTML, `absolute_url` may be
 * the employer's own domain. A bad token → 404 JSON. `boards.greenhouse.io/x` 301s to
 * `job-boards.greenhouse.io/x`; both are accepted.
 */
import { politeFetch } from "../fetcher.js";
import { SourceError } from "../errors.js";
import { decodeEntities, htmlToText } from "../../extract.js";
import { assertOkStatus, assertPlatformKey, finishJob, firstSegment, isValidPlatformKey, parseDate, parseJson, postingUrl, tryUrl, uniqueJobs, workplaceFrom } from "./common.js";

export const platform = "GREENHOUSE";
const API = "https://boards-api.greenhouse.io/v1/boards/";
const BOARD_HOSTS = new Set(["boards.greenhouse.io", "job-boards.greenhouse.io"]);

/**
 * @param {string} raw
 * @returns {{platformKey:string}|null}
 */
export function matchUrl(raw) {
  const u = tryUrl(raw);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  let key = null;
  if (BOARD_HOSTS.has(host)) {
    key = firstSegment(u) === "embed" ? u.searchParams.get("for") : firstSegment(u);
  } else if (host === "boards-api.greenhouse.io") {
    const m = /^\/v1\/boards\/([^/]+)/.exec(u.pathname);
    key = m ? decodeURIComponent(m[1]) : null;
  }
  return isValidPlatformKey(key) ? { platformKey: key } : null;
}

/** @param {string} platformKey @returns {string} the board page we store as the source URL */
export function canonicalUrl(platformKey) {
  return `https://job-boards.greenhouse.io/${encodeURIComponent(platformKey)}`;
}

/**
 * @param {{platformKey:string}} source
 * @param {{signal?:AbortSignal, fetcher?:Function}} [options]
 * @returns {Promise<{jobs:object[], complete:boolean, totalCount:number, companyName:string|null}>}
 * @throws {SourceError}
 */
export async function fetchJobs({ platformKey }, { signal, fetcher = politeFetch } = {}) {
  const key = assertPlatformKey(platformKey);
  const res = await fetcher(`${API}${encodeURIComponent(key)}/jobs?content=true`, { signal, accept: "json" });
  assertOkStatus(res);
  const body = parseJson(res.text, res.status);
  if (!body || !Array.isArray(body.jobs)) throw new SourceError("parse_error", { httpStatus: res.status, detail: "jobs_not_array" });
  const jobs = uniqueJobs(
    body.jobs.map((j) => {
      if (!j || typeof j !== "object" || j.id === undefined) return null;
      const id = String(j.id);
      const locationText = j.location?.name ?? null;
      return finishJob({
        externalId: id,
        title: j.title,
        url: postingUrl(j.absolute_url, `${canonicalUrl(key)}/jobs/${encodeURIComponent(id)}`),
        locationText,
        locations: Array.isArray(j.offices) ? j.offices.map((o) => ({ name: String(o?.location ?? o?.name ?? "").slice(0, 200) })).filter((o) => o.name) : null,
        workplace: workplaceFrom({ text: locationText }),
        department: Array.isArray(j.departments) ? j.departments[0]?.name : null,
        // Entity-encoded HTML: decode first, then strip tags (Brief v1 change 23).
        descriptionText: htmlToText(decodeEntities(j.content ?? "")),
        postedAt: parseDate(j.first_published ?? j.updated_at),
      });
    })
  );
  const companyName = body.jobs.find((j) => typeof j?.company_name === "string")?.company_name ?? null;
  const total = Number(body.meta?.total);
  return { jobs, complete: true, totalCount: Number.isFinite(total) ? total : jobs.length, companyName };
}
