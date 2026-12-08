/**
 * Source probe (plan §8.2 as amended by Brief v1 changes 21, 23 and 31, and phase 2 V1-21..24): detect the platform
 * from the URL pattern first (free), otherwise fetch the page once (10 s, 2 MB) and look for
 * an embedded board, then run the adapter's **first page only** to count jobs.
 * When nothing is detected, the page itself is read as a generic careers page (F5, deterministic
 * link pass only: the probe never calls AI). robots.txt is checked before that page fetch.
 * Never throws for an expected failure: the result says why and what the user can do.
 */
import { politeFetch } from "./fetcher.js";
import { SourceError, sourceErrorActions, sourceErrorMessage } from "./errors.js";
import { adapterFor, detectFromUrl, detectUnsupported } from "./adapters/index.js";
import { lookupAgency } from "./adapters/usajobs.js";
import { canonicalPageUrl, extractGenericJobs, platformKeyFor } from "./adapters/generic.js";
import { assertRobotsAllowed } from "./robots.js";
import { nameFromKey, tryUrl } from "./adapters/common.js";
import { extractLinks, greenhouseEmbedToken, looksLikeJavaScriptShell, pageTitle } from "../extract.js";
import { PLATFORM_LABELS } from "../catalog/index.js";
import { URL_MAX } from "../limits.js";

const SAMPLE_TITLES = 3;

function failure(code, vars = {}, extra = {}) {
  return { ok: false, errorCode: code, message: sourceErrorMessage(code, vars), actions: sourceErrorActions(code), ...extra };
}

function fromError(err) {
  if (err instanceof SourceError) return failure(err.code, err.vars ?? {});
  return failure("network");
}

function findEmbeddedBoard(html, pageUrl) {
  const token = greenhouseEmbedToken(html);
  if (token) {
    const hit = detectFromUrl(`https://job-boards.greenhouse.io/${token}`);
    if (hit) return { hit };
  }
  const links = extractLinks(html, pageUrl);
  for (const link of links) {
    const hit = detectFromUrl(link);
    if (hit && hit.platform !== "USAJOBS") return { hit };
  }
  for (const link of links) {
    const unsupported = detectUnsupported(link);
    if (unsupported) return { unsupported };
  }
  return {};
}

/**
 * F5 deterministic pass on the page the probe already fetched (no second fetch, never AI).
 * ≥ 3 job-like links → ok. 1–2 → ok with `needsAi: true` (wave 2 reads it with AI; until then
 * its checks fail with ai_unavailable). 0 → not_a_job_board, or needs_browser for a JS shell.
 * @param {{url:string, text:string}} page
 */
async function probeGeneric(page) {
  const final = tryUrl(page.url);
  if (!final || final.protocol !== "https:") return failure(looksLikeJavaScriptShell(page.text) ? "needs_browser" : "not_a_job_board");
  let read;
  let canonical;
  try {
    read = await extractGenericJobs(page.text, final.href);
    canonical = await canonicalPageUrl(final.href);
  } catch {
    return failure("not_a_job_board");
  }
  if (!canonical) return failure("url_blocked");
  if (read.jsShell && read.needsAi) return failure("needs_browser");
  if (read.jobs.length === 0) return failure("not_a_job_board");
  return {
    ok: true,
    platform: "GENERIC_HTML",
    platformKey: platformKeyFor(canonical),
    canonicalUrl: canonical,
    companyNameGuess: (read.pageTitle || final.hostname.replace(/^www\./, "")).slice(0, 120),
    jobCount: read.jobs.length,
    sampleTitles: read.jobs.slice(0, SAMPLE_TITLES).map((j) => j.title),
    complete: true,
    needsAi: read.needsAi,
  };
}

/**
 * Probe a pasted hiring-page URL (or a bare USAJOBS agency code).
 * @param {string} url
 * @param {{signal?:AbortSignal, fetcher?:Function}} [options] `fetcher` defaults to politeFetch
 * @returns {Promise<{ok:true, platform:string, platformKey:string, canonicalUrl:string, companyNameGuess:string, jobCount:number, sampleTitles:string[], complete:boolean}
 *   | {ok:false, errorCode:string, message:string, actions:string[], candidate?:object}>}
 *   `candidate` is present only for `not_found_or_empty`, so "Add anyway" can add it.
 *   A GENERIC_HTML result also carries `needsAi` (fewer than 3 job links; wave 2 reads it with AI).
 */
export async function probeSource(url, { signal, fetcher = politeFetch } = {}) {
  const input = typeof url === "string" ? url.trim() : "";
  if (!input || input.length > URL_MAX) return failure("url_blocked");

  let hit = detectFromUrl(input);
  let pageTitleGuess = "";
  if (!hit) {
    const unsupported = detectUnsupported(input);
    if (unsupported) return failure("unsupported_platform", { platform: PLATFORM_LABELS[unsupported] });
    if (!tryUrl(input)) return failure("url_blocked");
    let page;
    try {
      // robots.txt before the first fetch of a page that may turn out to be generic (V1-24).
      await assertRobotsAllowed(input, { signal, fetcher });
      page = await fetcher(input, { signal, accept: "html" });
    } catch (err) {
      return fromError(err);
    }
    if (page.status === 404 || page.status === 410) return failure("not_found");
    if (page.status === 401 || page.status === 403) return failure("blocked");
    if (page.status >= 500) return failure("server_error");
    if (page.status < 200 || page.status >= 300) return failure("not_a_job_board");
    hit = detectFromUrl(page.url);
    if (!hit) {
      const found = findEmbeddedBoard(page.text, page.url);
      if (found.unsupported) return failure("unsupported_platform", { platform: PLATFORM_LABELS[found.unsupported] });
      hit = found.hit ?? null;
    }
    if (!hit) return probeGeneric(page);
    pageTitleGuess = pageTitle(page.text);
  }

  const adapter = adapterFor(hit.platform);
  let agencyName = null;
  if (hit.platform === "USAJOBS") {
    try {
      const agency = await lookupAgency(hit.platformKey, { signal, fetcher });
      if (!agency) return failure("not_found");
      agencyName = agency.name;
    } catch (err) {
      return fromError(err);
    }
  }

  let result;
  try {
    result = await adapter.fetchJobs({ platformKey: hit.platformKey, url: hit.canonicalUrl }, { signal, fetcher, firstPageOnly: true });
  } catch (err) {
    return fromError(err);
  }
  const jobCount = Number.isFinite(result.totalCount) && result.totalCount !== null ? result.totalCount : result.jobs.length;
  const probe = {
    platform: hit.platform,
    platformKey: hit.platformKey,
    canonicalUrl: hit.canonicalUrl,
    companyNameGuess: (agencyName || result.companyName || pageTitleGuess || nameFromKey(hit.platformKey)).slice(0, 120),
    jobCount,
    sampleTitles: result.jobs.slice(0, SAMPLE_TITLES).map((j) => j.title),
    complete: result.complete,
  };
  // SmartRecruiters answers 200 + empty for an unknown company, so 0 there may be a typo (ENG-10).
  if (hit.platform === "SMARTRECRUITERS" && jobCount === 0) {
    return failure("not_found_or_empty", { id: hit.platformKey }, { candidate: probe });
  }
  return { ok: true, ...probe };
}
