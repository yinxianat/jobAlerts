/**
 * `Company.domain` (V1-16, SEC-P2-4, ENG-P2-16). A domain is **verified** only when:
 *  - one of the company's verified source URLs (a probed hiring page) is on it, or
 *  - a page on it, fetched by **our** SSRF guard (`politeFetch`, robots.txt honoured), links to one
 *    of those source URLs (an `<a href>`, or the URL written out in plain text).
 * Registrable domains come from Platform's vendored PSL (`registrableDomain`); `.gov`/`.edu`/`.us`
 * use the full host minus `www.`. Platform and job-board hosts are never a company domain.
 * Domain is never a lookup or dedupe key: two companies may share one (MockCollision).
 */
import { politeFetch } from "../../sources/fetcher.js";
import { assertRobotsAllowed } from "../../sources/robots.js";
import { detectFromUrl, PLATFORM_HOSTS } from "../../sources/adapters/index.js";
import { extractLinks } from "../../extract.js";
import { canonicalUrl, hostOf, registrableDomain } from "../../url-canon.js";

/** Registrable domains of job platforms, boards and aggregators: never a company's domain. */
export const NEVER_COMPANY_DOMAINS = Object.freeze([
  "greenhouse.io", "lever.co", "ashbyhq.com", "smartrecruiters.com", "workable.com", "myworkdayjobs.com", "myworkdaysite.com",
  "workday.com", "usajobs.gov", "governmentjobs.com", "icims.com", "jobvite.com", "taleo.net", "successfactors.com", "bamboohr.com",
  "breezy.hr", "recruitee.com", "jazzhr.com", "applytojob.com", "paylocity.com", "ultipro.com", "ukg.com", "adp.com", "dayforcehcm.com",
  "linkedin.com", "indeed.com", "glassdoor.com", "ziprecruiter.com", "monster.com", "simplyhired.com", "dice.com", "wellfound.com",
  "builtin.com", "propublica.org", "wikipedia.org", "crunchbase.com", "bloomberg.com", "google.com", "facebook.com", "x.com", "twitter.com",
]);

const PLATFORM_HOST_SET = new Set(Object.values(PLATFORM_HOSTS).flat());

/**
 * The domain to store for a host or URL, or null when it may not be stored (platform/job-board
 * host, public suffix, IP, invalid).
 * @param {string} hostOrUrl
 * @returns {string|null}
 */
export function companyDomainFor(hostOrUrl) {
  const d = registrableDomain(String(hostOrUrl ?? ""));
  if (!d) return null;
  const host = hostOf(/^[a-z][a-z0-9+.-]*:/i.test(hostOrUrl) ? hostOrUrl : `https://${hostOrUrl}`);
  if (host && PLATFORM_HOST_SET.has(host)) return null;
  if (NEVER_COMPANY_DOMAINS.some((n) => d === n || d.endsWith(`.${n}`))) return null;
  return d;
}

/**
 * Same hiring page? Canonical URL equality, or the same (platform, platformKey) when both are
 * recognised platform URLs (boards.greenhouse.io/x and job-boards.greenhouse.io/x are one board).
 * @param {string} a
 * @param {{url:string, platform?:string|null, platformKey?:string|null}} source
 * @returns {boolean}
 */
export function sameHiringPage(a, source) {
  const ca = canonicalUrl(a);
  if (!ca) return false;
  if (ca === canonicalUrl(source.url)) return true;
  const hit = detectFromUrl(ca);
  if (!hit) return false;
  const other = source.platform && source.platformKey ? { platform: source.platform, platformKey: source.platformKey } : detectFromUrl(source.url);
  return Boolean(other) && hit.platform === other.platform && String(hit.platformKey).toLowerCase() === String(other.platformKey).toLowerCase();
}

const BARE_URL = /https:\/\/[^\s"'<>()]{3,2048}/g;

/**
 * Links on a page: `<a href>` (and other link attributes) plus https URLs written in the text.
 * Only https links that canonicalise are kept.
 * @param {string} text
 * @param {string} baseUrl
 * @returns {string[]}
 */
export function pageLinks(text, baseUrl) {
  const out = new Set();
  for (const l of extractLinks(String(text ?? ""), baseUrl)) if (/^https:/i.test(l) && canonicalUrl(l)) out.add(l);
  for (const m of String(text ?? "").matchAll(BARE_URL)) {
    const u = m[0].replace(/[.,;:!?]+$/, "");
    if (canonicalUrl(u)) out.add(u);
  }
  return [...out].slice(0, 2000);
}

/**
 * Verify a company domain from candidate page URLs (V1-16).
 * @param {{pageUrls:string[], companySources:Array<{url:string, platform?:string, platformKey?:string}>,
 *   fetcher?:Function, signal?:AbortSignal, maxFetches?:number, sourceShortcut?:boolean}} input
 *   `pageUrls`: pages believed to be on the company's site, best first (fetched research sources, the
 *   claimed website). `companySources`: the company's verified hiring pages (probe ok).
 *   `sourceShortcut: false` skips "a source is itself on the domain" (F1: a generic page found by the
 *   model must not verify its own domain).
 * @returns {Promise<{domain:string|null, via:"source"|"link"|null, pageUrl:string|null, links:string[]}>}
 *   `links`: the https links found on the verified page (our guard's strings), for hiring-page discovery.
 */
export async function verifyDomain({ pageUrls, companySources, fetcher = politeFetch, signal, maxFetches = 2, sourceShortcut = true }) {
  const candidates = [];
  for (const u of pageUrls ?? []) {
    const d = typeof u === "string" && canonicalUrl(u) ? companyDomainFor(u) : null;
    if (d && !candidates.some((c) => c.domain === d)) candidates.push({ domain: d, url: u });
  }
  // A verified hiring page that is itself on the domain (a generic careers page on acme.com).
  for (const c of sourceShortcut ? candidates : []) {
    if ((companySources ?? []).some((s) => companyDomainFor(s.url) === c.domain)) return { domain: c.domain, via: "source", pageUrl: null, links: [] };
  }
  if (!companySources?.length) return { domain: null, via: null, pageUrl: null, links: [] };
  let fetches = 0;
  for (const c of candidates) {
    if (fetches >= maxFetches || signal?.aborted) break;
    fetches += 1;
    let res;
    try {
      await assertRobotsAllowed(c.url, { signal, fetcher });
      res = await fetcher(c.url, { signal, accept: "html" });
    } catch {
      continue;
    }
    if (!res || res.status < 200 || res.status >= 300) continue;
    if (companyDomainFor(res.url ?? c.url) !== c.domain) continue; // redirected off the domain
    const links = pageLinks(res.text, res.url ?? c.url);
    if (links.some((l) => companySources.some((s) => sameHiringPage(l, s)))) return { domain: c.domain, via: "link", pageUrl: c.url, links };
  }
  return { domain: null, via: null, pageUrl: null, links: [] };
}
