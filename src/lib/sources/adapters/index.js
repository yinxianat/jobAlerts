/**
 * Adapter registry and URL-pattern platform detection (plan §8.2 step 2).
 */
import * as greenhouse from "./greenhouse.js";
import * as lever from "./lever.js";
import * as ashby from "./ashby.js";
import * as smartrecruiters from "./smartrecruiters.js";
import * as usajobs from "./usajobs.js";
import { tryUrl } from "./common.js";

/** Phase-1 adapters by Platform enum value. */
export const ADAPTERS = Object.freeze({
  GREENHOUSE: greenhouse,
  LEVER: lever,
  ASHBY: ashby,
  SMARTRECRUITERS: smartrecruiters,
  USAJOBS: usajobs,
});

/** Platforms we can recognise but not read in phase 1 (host suffix → Platform). */
const PHASE2_HOSTS = [
  [/(^|\.)myworkdayjobs\.com$/, "WORKDAY"],
  [/(^|\.)myworkdaysite\.com$/, "WORKDAY"],
  [/^apply\.workable\.com$/, "WORKABLE"],
  [/(^|\.)governmentjobs\.com$/, "NEOGOV"],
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
 * @returns {string|null} a phase-2 Platform recognised from the host, if any
 */
export function detectUnsupported(raw) {
  const host = tryUrl(raw)?.hostname.toLowerCase();
  if (!host) return null;
  for (const [re, platform] of PHASE2_HOSTS) if (re.test(host)) return platform;
  return null;
}

/** Every host that belongs to a phase-1 platform board or API (re-probe classification). */
export const PLATFORM_HOSTS = Object.freeze({
  GREENHOUSE: ["boards.greenhouse.io", "job-boards.greenhouse.io", "boards-api.greenhouse.io"],
  LEVER: ["jobs.lever.co", "jobs.eu.lever.co", "api.lever.co", "api.eu.lever.co"],
  ASHBY: ["jobs.ashbyhq.com", "api.ashbyhq.com"],
  SMARTRECRUITERS: ["jobs.smartrecruiters.com", "careers.smartrecruiters.com", "api.smartrecruiters.com"],
  USAJOBS: ["www.usajobs.gov", "usajobs.gov", "data.usajobs.gov"],
});
