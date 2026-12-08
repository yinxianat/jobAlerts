/**
 * Deterministic signals, run before (and independent of) the AI (P2-3 as amended by V1-15, SEC-P2-3,
 * SEC-P2-18, ENG-P2-13). Nothing here reads model output.
 *
 * - **Federal + FERS (Measured)** only when the company was *founded* from a USAJOBS source
 *   (`Company.foundingPlatform = USAJOBS`). A USAJOBS page added later to an existing company changes
 *   nothing (SEC-P2-3).
 * - **Government domain (Measured)**: a *verified* `.mil` domain → federal; a verified state host
 *   (`*.ca.gov`, `*.ca.us`) → state/local. Any other `.gov` gives no sector signal (city, county or
 *   federal can't be told apart).
 * - **ProPublica Nonprofit Explorer (Cited)**: NONPROFIT only from (a) an EIN lookup that returns
 *   `subsection_code` 3, or (b) exactly one search hit whose normalised name equals the company's and
 *   whose state equals the verified `hqState` (and `subseccd` 3). Anything else is a hint for the
 *   extract step. EINs are stored as 9-digit strings (`strein`, never the integer `ein`).
 *   Endpoints verified by the Lead on 2026-12-03 (ENG-P2-13 table); fetched through `politeFetch`.
 * - **USAJOBS codelist**: an agency code is valid only if the public codelist lists it (enabled).
 */
import { politeFetch } from "../../sources/fetcher.js";
import { lookupAgency } from "../../sources/adapters/usajobs.js";
import { normalizeName } from "../../sources/watch.js";
import { US_STATES } from "../../catalog/locations.js";
import { PROVENANCE } from "./verify.js";

export const PROPUBLICA_API = "https://projects.propublica.org/nonprofits/api/v2";
export const PROPUBLICA_ORG_PAGE = "https://projects.propublica.org/nonprofits/organizations";
const EIN_IN_URL = /^https:\/\/projects\.propublica\.org\/nonprofits\/(?:api\/v2\/)?organizations\/(\d{9})(?:\.json)?\/?(?:[?#].*)?$/i;

/**
 * @param {unknown} value an EIN as an integer, "12-3456789" or "123456789"
 * @returns {string|null} 9 digits (leading zeros kept), or null
 */
export function normalizeEin(value) {
  if (typeof value === "number" && Number.isInteger(value) && value > 0 && value < 1e9) return String(value).padStart(9, "0");
  if (typeof value !== "string") return null;
  const digits = value.replace(/-/g, "").trim();
  return /^\d{9}$/.test(digits) ? digits : null;
}

/**
 * EINs named by ProPublica organization URLs among the gather's sources (tool results, not model text).
 * @param {Array<{url:string}>} sources
 * @returns {string[]}
 */
export function einsFromSources(sources) {
  const out = [];
  for (const s of sources ?? []) {
    const m = EIN_IN_URL.exec(String(s?.url ?? ""));
    if (m && !out.includes(m[1])) out.push(m[1]);
  }
  return out.slice(0, 3);
}

/**
 * SEC-P2-3: federal + FERS, Measured, only for a company founded from USAJOBS.
 * @param {{foundingPlatform?:string|null}} company
 * @returns {Array<{field:string, value:string, provenance:"MEASURED", basis:string}>}
 */
export function federalSignal(company) {
  if (company?.foundingPlatform !== "USAJOBS") return [];
  const basis = "usajobs_founding_source";
  return [
    { field: "sector", value: "GOVERNMENT_FEDERAL", provenance: PROVENANCE.MEASURED, basis },
    { field: "pension", value: "DEFINED_BENEFIT", provenance: PROVENANCE.MEASURED, basis },
    { field: "retirementSystem", value: "FERS", provenance: PROVENANCE.MEASURED, basis },
  ];
}

/**
 * Government sector from a **verified** domain.
 * @param {string|null} verifiedDomain
 * @returns {Array<{field:string, value:string, provenance:"MEASURED", basis:string}>}
 */
export function governmentDomainSignal(verifiedDomain) {
  const d = String(verifiedDomain ?? "").toLowerCase();
  if (!d) return [];
  if (d.endsWith(".mil")) return [{ field: "sector", value: "GOVERNMENT_FEDERAL", provenance: PROVENANCE.MEASURED, basis: "mil_domain" }];
  const m = /(?:^|\.)([a-z]{2})\.(?:gov|us)$/.exec(d);
  if (m && US_STATES[m[1].toUpperCase()]) return [{ field: "sector", value: "GOVERNMENT_STATE_LOCAL", provenance: PROVENANCE.MEASURED, basis: "state_domain" }];
  return [];
}

async function getJson(url, { fetcher, signal }) {
  const res = await fetcher(url, { signal, accept: "json" });
  if (res.status === 404) return { status: 404, body: null };
  if (res.status < 200 || res.status >= 300) return { status: res.status, body: null };
  try {
    return { status: res.status, body: JSON.parse(res.text) };
  } catch {
    return { status: res.status, body: null };
  }
}

/**
 * ProPublica nonprofit signal (V1-15, SEC-P2-18). Never throws: a network failure is "no signal".
 * @param {{eins?:string[], name?:string|null, normalizedName?:string|null, hqState?:string|null}} input
 *   `eins`: candidate EINs (stored `Company.ein`, ProPublica URLs in sources). `hqState` must be verified.
 * @param {{fetcher?:Function, signal?:AbortSignal}} [options]
 * @returns {Promise<{signal:{field:"sector", value:"NONPROFIT", provenance:"CITED", ein:string, sourceUrl:string, basis:string}|null,
 *   hints:Array<{name:string, city:string|null, state:string|null, ein:string|null}>}>}
 */
export async function propublicaSignal({ eins = [], name = null, normalizedName = null, hqState = null }, { fetcher = politeFetch, signal } = {}) {
  const hints = [];
  try {
    for (const raw of eins.slice(0, 3)) {
      const ein = normalizeEin(raw);
      if (!ein) continue;
      const { body } = await getJson(`${PROPUBLICA_API}/organizations/${ein}.json`, { fetcher, signal });
      const org = body?.organization;
      if (org && Number(org.subsection_code) === 3) {
        return { signal: { field: "sector", value: "NONPROFIT", provenance: PROVENANCE.CITED, ein, sourceUrl: `${PROPUBLICA_ORG_PAGE}/${ein}`, basis: "propublica_ein" }, hints };
      }
    }
    const wanted = normalizedName || (name ? normalizeName(name) : "");
    if (!wanted || !name) return { signal: null, hints };
    const { body } = await getJson(`${PROPUBLICA_API}/search.json?q=${encodeURIComponent(String(name).slice(0, 120))}`, { fetcher, signal });
    const orgs = Array.isArray(body?.organizations) ? body.organizations.slice(0, 25) : [];
    for (const o of orgs.slice(0, 3)) {
      hints.push({ name: String(o?.name ?? "").slice(0, 120), city: o?.city ? String(o.city).slice(0, 80) : null, state: o?.state ? String(o.state).slice(0, 2) : null, ein: normalizeEin(o?.strein) ?? normalizeEin(o?.ein) });
    }
    if (!hqState) return { signal: null, hints };
    const same = orgs.filter((o) => normalizeName(o?.name) === wanted && String(o?.state ?? "").toUpperCase() === hqState);
    if (same.length === 1 && Number(same[0].subseccd ?? same[0].subsection_code) === 3) {
      const ein = normalizeEin(same[0].strein) ?? normalizeEin(same[0].ein);
      if (ein) return { signal: { field: "sector", value: "NONPROFIT", provenance: PROVENANCE.CITED, ein, sourceUrl: `${PROPUBLICA_ORG_PAGE}/${ein}`, basis: "propublica_name_state" }, hints };
    }
  } catch {
    return { signal: null, hints };
  }
  return { signal: null, hints };
}

/**
 * Validate a USAJOBS agency code against the public codelist (P2-4 F1). Never throws.
 * @param {string|null} code
 * @param {{fetcher?:Function, signal?:AbortSignal}} [options]
 * @returns {Promise<{ok:true, code:string, name:string}|{ok:false, reason:"invalid"|"unknown"|"codelist_unavailable"}>}
 */
export async function validateAgencyCode(code, { fetcher = politeFetch, signal } = {}) {
  if (typeof code !== "string" || !/^[A-Z0-9]{2,8}$/.test(code)) return { ok: false, reason: "invalid" };
  try {
    const hit = await lookupAgency(code, { fetcher, signal });
    return hit ? { ok: true, code: hit.code, name: hit.name } : { ok: false, reason: "unknown" };
  } catch {
    return { ok: false, reason: "codelist_unavailable" };
  }
}
