/**
 * Adapter registry and URL-pattern platform detection (plan §8.2 step 2).
 */
import * as greenhouse from "./greenhouse.js";
import * as lever from "./lever.js";
import * as ashby from "./ashby.js";
import * as smartrecruiters from "./smartrecruiters.js";
import * as usajobs from "./usajobs.js";
import * as workable from "./workable.js";
import * as neogov from "./neogov.js";
import * as generic from "./generic.js";
import { tryUrl } from "./common.js";

/**
 * Adapters by Platform enum value. GENERIC_HTML never matches a URL pattern: the probe falls
 * back to it when no platform is detected (F5).
 */
export const ADAPTERS = Object.freeze({
  GREENHOUSE: greenhouse,
  LEVER: lever,
  ASHBY: ashby,
  SMARTRECRUITERS: smartrecruiters,
  USAJOBS: usajobs,
  WORKABLE: workable,
  NEOGOV: neogov,
  GENERIC_HTML: generic,
});

/**
 * Platforms we recognise but can't read (host → Platform). Workday is deferred (V1-21,
 * ENG-P2-10): its API answers plain requests with a JavaScript bot challenge.
 */
const UNSUPPORTED_HOSTS = [
  [/(^|\.)myworkdayjobs\.com$/, "WORKDAY"],
  [/(^|\.)myworkdaysite\.com$/, "WORKDAY"],
];

/**
 * @param {string} platform
 * @returns {object|null} the adapter module
 */
export function adapterFor(platform) {
  return ADAPTERS[platform] ?? null;
}

/**
 * Detect a supported board from a URL (or a bare USAJOBS agency code). Pure, no network.
 * @param {string} raw
 * @returns {{platform:string, platformKey:string, canonicalUrl:string}|null}
 */
export function detectFromUrl(raw) {
  for (const [platform, adapter] of Object.entries(ADAPTERS)) {
    const hit = adapter.matchUrl(raw);
    if (hit) return { platform, platformKey: hit.platformKey, canonicalUrl: adapter.canonicalUrl(hit.platformKey, raw) };
  }
  return null;
}

/**
 * @param {string} raw
 * @returns {string|null} a Platform we recognise from the host but can't read (Workday), if any
 */
export function detectUnsupported(raw) {
  const host = tryUrl(raw)?.hostname.toLowerCase();
  if (!host) return null;
  for (const [re, platform] of UNSUPPORTED_HOSTS) if (re.test(host)) return platform;
  return null;
}

/**
 * Every host that belongs to a platform board or API (re-probe classification in the runner).
 * GENERIC_HTML has none: see the runner request in the phase-2 sources report.
 */
export const PLATFORM_HOSTS = Object.freeze({
  GREENHOUSE: ["boards.greenhouse.io", "job-boards.greenhouse.io", "boards-api.greenhouse.io"],
  LEVER: ["jobs.lever.co", "jobs.eu.lever.co", "api.lever.co", "api.eu.lever.co"],
  ASHBY: ["jobs.ashbyhq.com", "api.ashbyhq.com"],
  SMARTRECRUITERS: ["jobs.smartrecruiters.com", "careers.smartrecruiters.com", "api.smartrecruiters.com"],
  USAJOBS: ["www.usajobs.gov", "usajobs.gov", "data.usajobs.gov"],
  WORKABLE: ["apply.workable.com"],
  NEOGOV: ["www.governmentjobs.com", "governmentjobs.com"],
});
