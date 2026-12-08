/**
 * Research verification (P2-3 as amended by V1-14, SEC-P2-1, SEC-P2-2, SEC-P2-9, SEC-P2-13, SEC-P2-15).
 * Pure and deterministic: no I/O, no clock. Everything the model says is a claim; this module decides
 * which claims survive, using only the server-extracted `sources` list from `runResearch`.
 *
 * A fact claim passes only if:
 *  (a) its `sourceUrl` canonically equals the `url` of a **fetched text** document in `sources`
 *      (search-only URLs and PDFs never support a claim);
 *  (b) its `evidence` (8+ words, ≤ 300 chars) is a normalised substring of **that** document;
 *  (c) for `sector` and `pension`, the document's host is authoritative: on the company's verified
 *      domain, a .gov / .mil / state host, or a retirement-system catalog host.
 * A claim that passes (a)–(b) but fails (c) is kept as low confidence and never written to a column.
 * Pension: DEFINED_BENEFIT / HYBRID need "pension" or a catalog system name in the quote, with no
 * negation within 6 words of it; a 401(k) is never a pension (SEC-P2-2).
 * The stored and rendered URL is always the `sources` string, never the model's spelling (SEC-P2-9).
 */
import { canonicalUrl, hostOf, registrableDomain } from "../../url-canon.js";
import { ENUMS } from "../../catalog/index.js";
import { US_STATES, textMentionsState } from "../../catalog/locations.js";
import { findSystem, isRetirementSystemHost, pensionKeywords, systemsNamedIn } from "./retirement-systems.js";

/** Provenance is a server enum; the model never supplies it (SEC-P2-13, SEC-P2-15). */
export const PROVENANCE = Object.freeze({ MEASURED: "MEASURED", CITED: "CITED", AI_JUDGMENT: "AI_JUDGMENT" });

/** Server-side caps for everything rendered from research (V1-27, SEC-P2-15, SEC-P2-22). */
export const CAPS = Object.freeze({ name: 120, whyThisOne: 300, reason: 160, quote: 300, title: 200, sources: 20, hqCity: 80, sourceUrlsPerCandidate: 5 });

/** Minimum words in an evidence quote (V1-14). */
export const MIN_EVIDENCE_WORDS = 8;
/** Words either side of a pension keyword that may not hold a negation (SEC-P2-2). */
export const NEGATION_WINDOW = 6;

const NEGATIONS = ["no", "not", "unlike", "instead", "without", "never", "neither", "nor", "none", "except", "don't", "doesn't", "isn't", "aren't", "won't", "cannot", "can't", "lack", "lacks"];

/**
 * Normalise text for substring comparison: lowercase, straight quotes, plain dashes, collapsed whitespace.
 * @param {string} text
 * @returns {string}
 */
export function normalizeText(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/[  -​  　]/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * @param {string} text
 * @returns {number} whitespace-separated words containing a letter or digit
 */
export function wordCount(text) {
  return normalizeText(text).split(" ").filter((w) => /[a-z0-9]/.test(w)).length;
}

/**
 * Cap prose for storage and rendering (plain text only; never HTML).
 * @param {unknown} value
 * @param {number} max
 * @returns {string|null}
 */
export function capText(value, max) {
  if (typeof value !== "string") return null;
   
  const s = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/[ \t]+/g, " ").trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/**
 * Index the gather's `sources` by canonical URL (first spelling wins).
 * @param {Array<{url:string, canonical?:string, title?:string|null, via?:string[], fetched?:boolean, quotable?:boolean, fetchedText?:string}>} sources
 * @returns {Map<string, object>}
 */
export function indexSources(sources) {
  const map = new Map();
  for (const s of Array.isArray(sources) ? sources : []) {
    if (!s || typeof s.url !== "string") continue;
    const c = s.canonical ?? canonicalUrl(s.url);
    if (c && !map.has(c)) map.set(c, { ...s, canonical: c });
  }
  return map;
}

/**
 * The source a model URL refers to, by canonical equality, or null. Bad schemes and invented URLs
 * resolve to null.
 * @param {unknown} url
 * @param {Map<string, object>} index from indexSources
 * @returns {object|null}
 */
export function resolveSource(url, index) {
  if (typeof url !== "string") return null;
  const c = canonicalUrl(url);
  return c ? index.get(c) ?? null : null;
}

/**
 * SEC-P2-1 (a)+(b): bind an evidence quote to the fetched text document it cites.
 * @param {{sourceUrl:unknown, evidence:unknown}} claim
 * @param {Map<string, object>} index
 * @returns {{ok:true, source:object, quote:string}|{ok:false, reason:string, source?:object}}
 *   reasons: no_source_url, not_in_sources, not_fetched, not_quotable, no_evidence, too_short, too_long, not_in_document
 */
export function bindEvidence(claim, index) {
  if (typeof claim?.sourceUrl !== "string" || !claim.sourceUrl) return { ok: false, reason: "no_source_url" };
  const source = resolveSource(claim.sourceUrl, index);
  if (!source) return { ok: false, reason: "not_in_sources" };
  if (!source.fetched) return { ok: false, reason: "not_fetched", source };
  if (!source.quotable || typeof source.fetchedText !== "string") return { ok: false, reason: "not_quotable", source };
  if (typeof claim.evidence !== "string" || !claim.evidence.trim()) return { ok: false, reason: "no_evidence", source };
  const quote = claim.evidence.trim();
  if (quote.length > CAPS.quote) return { ok: false, reason: "too_long", source };
  if (wordCount(quote) < MIN_EVIDENCE_WORDS) return { ok: false, reason: "too_short", source };
  if (!normalizeText(source.fetchedText).includes(normalizeText(quote))) return { ok: false, reason: "not_in_document", source };
  return { ok: true, source, quote };
}

/**
 * A government host: .gov, .mil, or a state/locality host under `.<state>.us`.
 * @param {string|null} host
 * @returns {boolean}
 */
export function isGovernmentHost(host) {
  const h = String(host ?? "").toLowerCase().replace(/\.$/, "");
  if (!h) return false;
  if (h.endsWith(".gov") || h.endsWith(".mil")) return true;
  const m = /\.([a-z]{2})\.us$/.exec(h);
  return Boolean(m && US_STATES[m[1].toUpperCase()]);
}

/**
 * SEC-P2-1 (c): may a page on this host set a company's sector or pension?
 * @param {string|null} host
 * @param {{verifiedDomain?:string|null}} ctx
 * @returns {boolean}
 */
export function isAuthoritativeHost(host, { verifiedDomain = null } = {}) {
  if (!host) return false;
  if (isGovernmentHost(host) || isRetirementSystemHost(host)) return true;
  if (!verifiedDomain) return false;
  const d = registrableDomain(host);
  return Boolean(d) && d === verifiedDomain;
}

function words(text) {
  return normalizeText(text).replace(/[^a-z0-9'() ]+/g, " ").split(" ").filter(Boolean);
}

/**
 * SEC-P2-2: does this quote support DEFINED_BENEFIT / HYBRID?
 * @param {string} quote already bound to its document
 * @returns {{ok:true, systems:Array<{id:string,label:string}>}|{ok:false, reason:"no_pension_keyword"|"negated"|"only_401k"}}
 */
export function checkPensionEvidence(quote) {
  const w = words(quote);
  const joined = ` ${w.join(" ")} `;
  const keywords = pensionKeywords();
  const positions = [];
  for (const kw of keywords) {
    const kwWords = words(kw);
    if (kwWords.length === 0) continue;
    for (let i = 0; i + kwWords.length <= w.length; i++) {
      if (kwWords.every((k, j) => w[i + j] === k)) positions.push([i, i + kwWords.length - 1]);
    }
  }
  if (positions.length === 0) return { ok: false, reason: /401\s*\(?k\)?|403\s*\(?b\)?|457\s*\(?b\)?/.test(joined) ? "only_401k" : "no_pension_keyword" };
  const negatedAt = (i) => NEGATIONS.includes(w[i]) || w[i]?.endsWith("n't");
  for (const [start, end] of positions) {
    for (let i = Math.max(0, start - NEGATION_WINDOW); i <= Math.min(w.length - 1, end + NEGATION_WINDOW); i++) {
      if (i >= start && i <= end) continue;
      if (negatedAt(i)) return { ok: false, reason: "negated" };
    }
  }
  if (/\bdoes not offer\b|\binstead of\b/.test(joined)) return { ok: false, reason: "negated" };
  return { ok: true, systems: systemsNamedIn(quote) };
}

function valueSupported(field, value, quote) {
  const q = normalizeText(quote);
  switch (field) {
    case "hqCity":
      return q.includes(normalizeText(value));
    case "hqState":
      return textMentionsState(quote, value);
    case "retirementSystem": {
      const sys = findSystem(value);
      return Boolean(sys) && systemsNamedIn(quote).some((s) => s.id === sys.id);
    }
    default:
      return true;
  }
}

function normaliseValue(field, raw, source) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return null;
  switch (field) {
    case "sector":
      return ENUMS.Sector.includes(value) && value !== "UNKNOWN" ? value : null;
    case "pension":
      return ENUMS.PensionStatus.includes(value) && value !== "UNKNOWN" ? value : null;
    case "hqState":
      return US_STATES[value.toUpperCase()] ? value.toUpperCase() : null;
    case "hqCity":
      return capText(value, CAPS.hqCity);
    case "retirementSystem":
      return findSystem(value)?.label ?? null;
    case "website": {
      // Only a site on the cited document's registrable domain; stored as the origin (no model path).
      const c = canonicalUrl(value);
      if (!c) return null;
      const d = registrableDomain(c);
      if (!d || d !== registrableDomain(source.url)) return null;
      return `${new URL(c).origin}/`;
    }
    default:
      return null;
  }
}

/**
 * Verify F2 fact claims against the gather's sources.
 * @param {Array<{field:string, value:string, evidence:string|null, sourceUrl:string|null, confidence:string}>} facts from the extract schema
 * @param {object[]} sources runResearch().sources
 * @param {{verifiedDomain?:string|null}} [ctx]
 * @returns {{verified:Array<{field:string, value:string, quote:string, sourceUrl:string, sourceHost:string, provenance:"CITED", authoritative:boolean}>,
 *   lowConfidence:Array<{field:string, value:string, quote:string, sourceUrl:string, sourceHost:string, provenance:"AI_JUDGMENT", reason:string}>,
 *   rejected:Array<{field:string, reason:string}>}}
 */
export function verifyFacts(facts, sources, { verifiedDomain = null } = {}) {
  const index = indexSources(sources);
  const verified = [];
  const lowConfidence = [];
  const rejected = [];
  for (const f of Array.isArray(facts) ? facts : []) {
    const field = f?.field;
    const bound = bindEvidence(f ?? {}, index);
    if (!bound.ok) {
      rejected.push({ field, reason: bound.reason });
      continue;
    }
    const value = normaliseValue(field, f.value, bound.source);
    if (!value) {
      rejected.push({ field, reason: "bad_value" });
      continue;
    }
    if (!valueSupported(field, value, bound.quote)) {
      rejected.push({ field, reason: "value_not_in_quote" });
      continue;
    }
    if (field === "pension" && (value === "DEFINED_BENEFIT" || value === "HYBRID")) {
      const p = checkPensionEvidence(bound.quote);
      if (!p.ok) {
        rejected.push({ field, reason: p.reason });
        continue;
      }
    }
    const sourceHost = hostOf(bound.source.url);
    const entry = { field, value, quote: bound.quote, sourceUrl: bound.source.url, sourceHost };
    const needsAuthority = field === "sector" || field === "pension";
    if (needsAuthority && !isAuthoritativeHost(sourceHost, { verifiedDomain })) {
      lowConfidence.push({ ...entry, provenance: PROVENANCE.AI_JUDGMENT, reason: "not_authoritative" });
      continue;
    }
    verified.push({ ...entry, provenance: PROVENANCE.CITED, authoritative: needsAuthority });
  }
  return { verified: firstPerField(verified), lowConfidence: lowConfidence.slice(0, 12), rejected };
}

function firstPerField(list) {
  const seen = new Set();
  return list.filter((e) => (seen.has(e.field) ? false : (seen.add(e.field), true)));
}

/**
 * Normalised name tokens (legal suffixes and filler dropped), for the name-mismatch warning.
 * @param {string} name
 * @returns {string[]}
 */
export function nameTokens(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t && !["inc", "llc", "ltd", "corp", "corporation", "co", "company", "plc", "the", "of", "and", "careers", "jobs", "at", "job", "board"].includes(t));
}

/**
 * Token overlap between a candidate's name and a probed board's name guess (SEC-P2-8), 0..1:
 * |shared| / |tokens of the shorter name|. "Mock Acme" vs "MockAcme" also counts as a match
 * (the joined forms are compared).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function nameOverlap(a, b) {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (ta.length === 0 || tb.length === 0) return 0;
  if (ta.join("") === tb.join("")) return 1;
  const sb = new Set(tb);
  const shared = [...new Set(ta)].filter((t) => sb.has(t)).length;
  return shared / Math.min(new Set(ta).size, sb.size);
}

/** Below this overlap, the card warns "This page is titled “{companyNameGuess}”" (SEC-P2-8). */
export const NAME_MISMATCH_BELOW = 0.5;

/**
 * Bind one F1 candidate's URLs to `sources` (the pure half; probes and the domain check come after).
 * @param {object} candidate from the company-search schema
 * @param {Map<string, object>} index from indexSources
 * @returns {{name:string, whyThisOne:string|null, hqCity:string|null, hqState:string|null, sectorGuess:string,
 *   sourceUrls:string[], website:{url:string|null, canonical:string|null}, agencyCode:string|null,
 *   pages:Array<{canonical:string, url:string|null, host:string|null, origin:"sources"|null}>}}
 */
export function bindSearchCandidate(candidate, index) {
  const sourceUrls = [];
  for (const u of candidate?.sourceUrls ?? []) {
    const s = resolveSource(u, index);
    if (s && !sourceUrls.includes(s.url)) sourceUrls.push(s.url);
  }
  const websiteCanonical = typeof candidate?.website === "string" ? canonicalUrl(candidate.website) : null;
  const websiteSource = websiteCanonical ? index.get(websiteCanonical) ?? null : null;
  const pages = [];
  for (const u of candidate?.hiringPageUrls ?? []) {
    const c = typeof u === "string" ? canonicalUrl(u) : null;
    if (!c || pages.some((p) => p.canonical === c)) continue; // javascript:, data:, IPs… never kept
    const s = index.get(c);
    pages.push({ canonical: c, url: s ? s.url : null, host: hostOf(c), origin: s ? "sources" : null });
  }
  const code = typeof candidate?.usajobsAgencyCode === "string" ? candidate.usajobsAgencyCode.trim().toUpperCase() : "";
  return {
    name: capText(candidate?.name, CAPS.name) ?? "",
    whyThisOne: capText(candidate?.whyThisOne, CAPS.whyThisOne),
    hqCity: capText(candidate?.hqCity, CAPS.hqCity),
    hqState: typeof candidate?.hqState === "string" && US_STATES[candidate.hqState] ? candidate.hqState : null,
    sectorGuess: ENUMS.Sector.includes(candidate?.sectorGuess) ? candidate.sectorGuess : "UNKNOWN",
    sourceUrls: sourceUrls.slice(0, CAPS.sourceUrlsPerCandidate),
    website: { url: websiteSource ? websiteSource.url : null, canonical: websiteCanonical },
    agencyCode: /^[A-Z0-9]{2,8}$/.test(code) ? code : null,
    pages: pages.slice(0, 5),
  };
}

/**
 * Bind F3 relink candidates to `sources`. A candidate not in sources keeps only its canonical form,
 * so the domain step can still verify it from a guarded fetch.
 * @param {Array<{url:string, reason:string, sourceUrl:string|null}>} candidates
 * @param {Map<string, object>} index
 * @param {{excludeCanonical?:string[]}} [ctx] URLs never offered (the broken page itself)
 * @returns {Array<{canonical:string, url:string|null, host:string|null, origin:"sources"|null, reason:string|null}>}
 */
export function bindRelinkCandidates(candidates, index, { excludeCanonical = [] } = {}) {
  const out = [];
  for (const cand of Array.isArray(candidates) ? candidates : []) {
    const c = typeof cand?.url === "string" ? canonicalUrl(cand.url) : null;
    if (!c || excludeCanonical.includes(c) || out.some((o) => o.canonical === c)) continue;
    const s = index.get(c);
    out.push({ canonical: c, url: s ? s.url : null, host: hostOf(c), origin: s ? "sources" : null, reason: capText(cand.reason, CAPS.reason) });
  }
  return out.slice(0, 5);
}

/**
 * The sources worth storing (SEC-P2-22): URL and title only, never page text, at most 20.
 * @param {object[]} sources
 * @param {string[]} [prefer] URLs that must be kept first (the cited ones)
 * @returns {Array<{url:string, title:string|null}>}
 */
export function storableSources(sources, prefer = []) {
  const list = Array.isArray(sources) ? sources : [];
  const byUrl = new Map(list.map((s) => [s.url, s]));
  const ordered = [...prefer.filter((u) => byUrl.has(u)).map((u) => byUrl.get(u)), ...list];
  const seen = new Set();
  const out = [];
  for (const s of ordered) {
    if (!s?.url || seen.has(s.url)) continue;
    seen.add(s.url);
    out.push({ url: s.url, title: capText(s.title ?? null, CAPS.title) });
    if (out.length >= CAPS.sources) break;
  }
  return out;
}
