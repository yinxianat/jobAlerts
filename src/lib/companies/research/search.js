/**
 * F1: company search by name (P2-4 F1 as amended by V1-17, V1-20, V1-26, SEC-P2-8, SEC-P2-13).
 *
 * Route → `enqueueCompanySearch` (budget gate, 10/h, dedupe) → `company.search` item →
 * `runCompanySearch`: deterministic budget re-check → gather → extract → bind every URL to the
 * gather's `sources` → USAJOBS codes checked against the codelist → probes (≤ 8, quota-counted,
 * stored unmodified as DONE `source.probe` items owned by the caller) → domain check through our
 * own guard → hiring pages found on the verified domain → result.
 *
 * A hiring page is **verified** only if it came from `sources` (or the codelist, or a link on the
 * candidate's verified domain) **and** its probe is ok; a GENERIC_HTML page must also be on the
 * verified domain. `provenance`, `verified` and `jobCount` are computed here, never by the model.
 * "Add" (`addCompaniesFromSearch`) takes 1–5 of the caller's probe items in one transaction.
 */
import { limitsApply } from "../../auth/limit-policy.js";
import { createHash } from "node:crypto";
import prisma from "../../db.js";
import { WorkError } from "../../jobs/queue.js";
import { FeatureError } from "../../catalog/error-codes.js";
import { PRIORITY, WORK_TYPES } from "../../catalog/index.js";
import { MAX_WATCHED_COMPANIES } from "../../limits.js";
import { RUN_TX } from "../../timeouts.js";
import { logger } from "../../logger.js";
import searchSchema from "../../ai/schemas/company-search.js";
import { canonicalUrl, hostOf } from "../../url-canon.js";
import { US_STATE_CODES } from "../../ai/untrusted.js";
import { assertGenericRoom, assertSourceRoom, findOrCreateSource, loadProbeForUser, startManualRun, syncSourceActivity } from "../../sources/watch.js";
import { canonicalUrl as usajobsUrl } from "../../sources/adapters/usajobs.js";
import { politeFetch } from "../../sources/fetcher.js";
import { probeSource } from "../../sources/probe.js";
import { CAPS, NAME_MISMATCH_BELOW, PROVENANCE, bindSearchCandidate, capText, indexSources, nameOverlap, storableSources } from "./verify.js";
import { companyDomainFor, sameHiringPage, verifyDomain } from "./domain.js";
import { validateAgencyCode } from "./signals.js";
import { assertBudgetAtEnqueue, assertBudgetAtRun, enqueueRateLimited, gatherAndExtract, probeAndStore, toWorkError } from "./common.js";
import { enqueueFirstFacts } from "./facts.js";

export const FEATURE = "company.search";
/** Result shape version (Frontend codes against it). */
export const SEARCH_RESULT_VERSION = 1;

const SYSTEM = [
  "You help a US job seeker find the official hiring pages of an employer they name.",
  "Use web_search to find the employer, then web_fetch its own website (About or Careers page) to confirm who it is.",
  "Prefer official sources: the employer's own site, its job board (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, USAJOBS, governmentjobs.com) or a government site.",
  "Several different organisations may share the name; list each plausible one separately.",
  "Never use LinkedIn, Indeed or Glassdoor.",
].join(" ");

const GATHER = [
  "Find up to five employers matching the name in the request (and its city/state, when given).",
  "For each, find its official website and the page where it lists job openings.",
  "Fetch the pages that prove which employer is which. Then summarise what you found.",
].join(" ");

const EXTRACT = [
  "From the research documents, list up to five candidate employers matching the request.",
  "Use only URLs that appear in the documents or in your research; never invent or guess a URL.",
  "hiringPageUrls: the employer's job-board or careers pages. sourceUrls: the pages that identify the employer.",
  "usajobsAgencyCode: only for a US federal agency, its USAJOBS agency code; otherwise null.",
  "whyThisOne: one short plain sentence on how this candidate differs from the others.",
].join(" ");

const NAME_MAX = 120;
const CITY_MAX = 80;

/**
 * Validate the search input (route body).
 * @param {unknown} body
 * @returns {{ok:true, value:{name:string, city:string|null, state:string|null}}|{ok:false, field:string, message:string}}
 */
export function parseSearchInput(body) {
  const clean = (v) => (typeof v === "string" ? v.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim() : v);  
  const name = clean(body?.name);
  if (typeof name !== "string" || name.length < 2 || name.length > NAME_MAX) return { ok: false, field: "name", message: `Type a company name (2–${NAME_MAX} characters).` };
  let city = clean(body?.city ?? null);
  if (city === "" || city === null || city === undefined) city = null;
  else if (typeof city !== "string" || city.length > CITY_MAX) return { ok: false, field: "city", message: `Use up to ${CITY_MAX} characters for the city.` };
  let state = body?.state ?? null;
  if (state === "" || state === null) state = null;
  else if (typeof state !== "string" || !/^[A-Z]{2}$/.test(state.toUpperCase())) return { ok: false, field: "state", message: "Choose a US state." };
  else state = state.toUpperCase();
  if (state && !US_STATE_CODES.includes(state)) return { ok: false, field: "state", message: "Choose a US state." };
  return { ok: true, value: { name, city, state } };
}

/**
 * POST /api/companies/search: budget gate, 10/hour, then enqueue (dedupe per user and query).
 * @param {{id:string}} user
 * @param {{name:string, city:string|null, state:string|null}} input validated
 * @returns {Promise<{workItemId:string}>}
 * @throws {FeatureError} 403 research_unavailable, 429 rate_limited; WorkError too_many_active_work
 */
export async function enqueueCompanySearch(user, input) {
  await assertBudgetAtEnqueue(user.id, FEATURE);
  const key = `search:${user.id}:${createHash("sha1").update(JSON.stringify([input.name.toLowerCase(), input.city?.toLowerCase() ?? null, input.state])).digest("hex")}`;
  const r = await enqueueRateLimited({ type: WORK_TYPES.COMPANY_SEARCH, userId: user.id, payload: input, dedupeKey: key, priority: PRIORITY.SEARCH });
  return { workItemId: r.id };
}

function pageView(page) {
  return {
    url: page.url, host: page.host, platform: page.platform ?? null, platformKey: page.platformKey ?? null,
    jobCount: page.jobCount ?? null, sampleTitles: page.sampleTitles ?? [], verified: page.verified, provenance: page.verified ? PROVENANCE.MEASURED : null,
    probeWorkItemId: page.verified ? page.probeWorkItemId : null, reason: page.verified ? null : page.reason,
    probeError: page.probeError ?? null, probeMessage: page.probeMessage ?? null, nameMismatch: page.nameMismatch ?? null,
    existingCompanyId: page.existingCompanyId ?? null,
  };
}

async function existingFor(userId, pages) {
  const out = new Map();
  for (const p of pages) {
    if (!p.verified) continue;
    const src = await prisma.companySource.findFirst({ where: { OR: [{ platform: p.platform, platformKey: p.platformKey }, { url: p.probeCanonicalUrl }] }, select: { companyId: true } });
    if (!src) continue;
    const w = await prisma.watchedCompany.findUnique({ where: { userId_companyId: { userId, companyId: src.companyId } }, select: { id: true } });
    out.set(p, { companyId: src.companyId, watching: Boolean(w) });
  }
  return out;
}

function applyProbe(page, probe, candidateName) {
  if (!probe.result) {
    page.verified = false;
    page.reason = probe.skipped ?? "probe_timeout";
    return;
  }
  const r = probe.result;
  if (!r.ok) {
    page.verified = false;
    page.reason = "probe_failed";
    page.probeError = typeof r.errorCode === "string" ? r.errorCode : "network";
    page.probeMessage = capText(r.message, 200);
    return;
  }
  page.platform = r.platform;
  page.platformKey = r.platformKey;
  page.probeCanonicalUrl = r.canonicalUrl;
  page.jobCount = Number.isFinite(r.jobCount) ? r.jobCount : null;
  page.sampleTitles = (Array.isArray(r.sampleTitles) ? r.sampleTitles : []).slice(0, 3).map((t) => capText(t, CAPS.title)).filter(Boolean);
  page.probeWorkItemId = probe.probeWorkItemId;
  page.url ??= r.canonicalUrl;
  page.nameMismatch = nameOverlap(candidateName, r.companyNameGuess) < NAME_MISMATCH_BELOW ? capText(r.companyNameGuess, CAPS.name) : null;
  page.verified = true;
  page.reason = null;
}

/**
 * The `company.search` handler body.
 * @param {{id:string, payload:{name:string, city?:string|null, state?:string|null}, requestedById:string}} item
 * @param {{signal?:AbortSignal, deadlineAt:number, progress?:Function}} ctx
 * @param {{probe?:Function, fetcher?:Function}} [deps] test seams (`probeSource`, `politeFetch`)
 * @returns {Promise<object>} the stored result (see the report's §2 API)
 */
export async function runCompanySearch(item, ctx, { probe = probeSource, fetcher = politeFetch } = {}) {
  const userId = item.requestedById;
  const { name, city = null, state = null } = item.payload ?? {};
  if (!userId || typeof name !== "string") throw new WorkError("invalid_input", "Type a company name to search for.");
  await assertBudgetAtRun(userId, FEATURE);
  const fields = { typedName: name, ...(city ? { city } : {}), ...(state ? { state } : {}) };
  let gathered;
  try {
    gathered = await gatherAndExtract({
      feature: FEATURE, userId, schema: searchSchema, system: SYSTEM, gatherInstructions: GATHER, extractInstructions: EXTRACT,
      fields, deadlineAt: ctx.deadlineAt, signal: ctx.signal, progress: ctx.progress,
    });
  } catch (err) {
    throw toWorkError(err);
  }
  const { research, json } = gathered;
  const index = indexSources(research.sources);
  const candidates = (json?.candidates ?? []).map((c) => bindSearchCandidate(c, index)).filter((c) => c.name);

  // USAJOBS agencies: only codes the public codelist lists (P2-4 F1); shown by the codelist name.
  for (const c of candidates) {
    c.agency = null;
    if (!c.agencyCode) continue;
    const v = await validateAgencyCode(c.agencyCode, { fetcher, signal: ctx.signal });
    if (v.ok) {
      c.agency = { code: v.code, name: v.name };
      const url = usajobsUrl(v.code);
      if (!c.pages.some((p) => p.canonical === canonicalUrl(url))) c.pages.unshift({ canonical: canonicalUrl(url), url, host: hostOf(url), origin: "codelist" });
    } else {
      c.agencyRejected = v.reason;
    }
  }

  await ctx.progress?.({ stage: "probe" });
  let budgetLeft = 8;
  const probeRound = async (pages) => {
    const todo = pages.filter((p) => p.origin && p.verified === undefined).slice(0, budgetLeft);
    budgetLeft -= todo.length;
    const results = await probeAndStore({ userId, urls: todo.map((p) => p.url), via: FEATURE, parentId: item.id, signal: ctx.signal, deadlineAt: ctx.deadlineAt, probe });
    return new Map(todo.map((p) => [p, results.find((r) => r.url === p.url)]));
  };
  const all = () => candidates.flatMap((c) => c.pages.map((p) => [c, p]));
  const round1 = await probeRound(all().map(([, p]) => p));
  for (const [c, p] of all()) if (round1.has(p)) applyProbe(p, round1.get(p), c.name);

  // Domain (V1-16) through our guard: the claimed website or a cited page must link to a verified page.
  await ctx.progress?.({ stage: "verify" });
  for (const c of candidates) {
    const okPages = c.pages.filter((p) => p.verified).map((p) => ({ url: p.probeCanonicalUrl, platform: p.platform, platformKey: p.platformKey }));
    c.domain = null;
    if (okPages.length === 0 || Date.now() > ctx.deadlineAt - 15_000) continue;
    const pageUrls = [c.website.canonical, ...c.sourceUrls].filter(Boolean);
    const d = await verifyDomain({ pageUrls, companySources: okPages.filter((s) => s.platform !== "GENERIC_HTML"), fetcher, signal: ctx.signal, sourceShortcut: false }).catch(() => ({ domain: null, links: [] }));
    if (!d.domain) continue;
    c.domain = d.domain;
    for (const p of c.pages) {
      if (p.origin === null && d.links.some((l) => sameHiringPage(l, { url: p.canonical }))) {
        p.origin = "domain";
        p.url = d.links.find((l) => sameHiringPage(l, { url: p.canonical }));
      }
    }
  }
  const round2 = await probeRound(all().map(([, p]) => p));
  for (const [c, p] of all()) if (round2.has(p)) applyProbe(p, round2.get(p), c.name);

  for (const c of candidates) {
    for (const p of c.pages) {
      if (p.verified === undefined) {
        p.verified = false;
        p.reason = p.origin ? "probe_quota" : "not_in_sources";
      }
      // SEC-P2-8 (c): a generic careers page only counts on the candidate's verified domain.
      if (p.verified && p.platform === "GENERIC_HTML" && (!c.domain || companyDomainFor(p.probeCanonicalUrl) !== c.domain)) {
        p.verified = false;
        p.reason = "off_domain";
      }
      if (!p.origin) p.url = null; // never render a URL the tools didn't return
    }
  }
  const existing = await existingFor(userId, candidates.flatMap((c) => c.pages));
  const out = candidates.map((c, i) => {
    const pages = c.pages.map((p) => ({ ...pageView(p), existingCompanyId: existing.get(p)?.companyId ?? null }));
    const firstExisting = c.pages.map((p) => existing.get(p)).find(Boolean) ?? null;
    return {
      key: `c${i}`,
      name: c.name,
      whyThisOne: c.whyThisOne,
      provenance: PROVENANCE.AI_JUDGMENT,
      website: c.website.url ?? (c.domain && c.website.canonical && companyDomainFor(c.website.canonical) === c.domain ? c.website.canonical : null),
      domain: c.domain,
      hqCity: c.hqCity,
      hqState: c.hqState,
      sectorGuess: c.sectorGuess,
      agency: c.agency,
      agencyRejected: c.agencyRejected ?? null,
      hiringPages: pages,
      verifiedCount: pages.filter((p) => p.verified).length,
      existingCompanyId: firstExisting?.companyId ?? null,
      watching: c.pages.some((p) => existing.get(p)?.watching),
      sourceUrls: c.sourceUrls,
    };
  });
  const cited = out.flatMap((c) => [...c.sourceUrls, ...c.hiringPages.map((p) => p.url).filter(Boolean)]);
  return {
    version: SEARCH_RESULT_VERSION,
    query: { name, city, state },
    candidates: out,
    foundNothing: !out.some((c) => c.verifiedCount > 0),
    sources: storableSources(research.sources.filter((s) => cited.includes(s.url)), cited),
    incomplete: Boolean(research.hiddenToolResults) || research.toolErrors.length > 0,
  };
}

/**
 * POST /api/companies {probeWorkItemIds:[1..5], companyName?, label?}: add one company from 1–5 of the
 * caller's finished probe items (from a search), in one transaction (V1-17). The company comes from
 * the first page; the others attach to it. Shared fields come only from probes (SEC-P2-13); facts
 * research runs afterwards (F2).
 * @param {{id:string, role:string}} user
 * @param {{probeWorkItemIds:unknown, companyName?:string|null, label?:string|null}} input
 * @returns {Promise<{company:object, source:object, sources:object[], watch:object, firstCheckRunId:string, matchWorkItemId:string|null, factsWorkItemId:string|null}>}
 * @throws {FeatureError} invalid_input, probe_*, already_watching, watch_limit, source_limit, source_belongs_to_other_company
 */
export async function addCompaniesFromSearch(user, { probeWorkItemIds, companyName = null, label = null }) {
  if (!Array.isArray(probeWorkItemIds) || probeWorkItemIds.length < 1 || probeWorkItemIds.length > 5 || new Set(probeWorkItemIds).size !== probeWorkItemIds.length) {
    throw new FeatureError(400, "invalid_input", "Choose between 1 and 5 hiring pages to add.", { field: "probeWorkItemIds" });
  }
  const probes = [];
  for (const id of probeWorkItemIds) probes.push(await loadProbeForUser(user, id));
  const run = () => prisma.$transaction(async (db) => {
    const first = await findOrCreateSource(db, probes[0], { userId: user.id });
    if (first.created) await db.company.updateMany({ where: { id: first.source.companyId, foundingPlatform: null }, data: { foundingPlatform: first.source.platform } });
    const companyId = first.source.companyId;
    const found = [first.source];
    for (const p of probes.slice(1)) {
      const f = await findOrCreateSource(db, p, { userId: user.id, companyId });
      if (f.source.companyId !== companyId) throw new FeatureError(409, "source_belongs_to_other_company", undefined, { companyId: f.source.companyId });
      if (!found.some((s) => s.id === f.source.id)) found.push(f.source);
    }
    const existingWatch = await db.watchedCompany.findUnique({ where: { userId_companyId: { userId: user.id, companyId } } });
    const mine = await db.sourceWatch.findMany({ where: { userId: user.id, sourceId: { in: found.map((s) => s.id) }, hidden: false } });
    const newOnes = found.filter((s) => !mine.some((w) => w.sourceId === s.id));
    if (existingWatch && newOnes.length === 0) throw new FeatureError(409, "already_watching", undefined, { companyId });
    if (!existingWatch && limitsApply(user) && (await db.watchedCompany.count({ where: { userId: user.id } })) >= MAX_WATCHED_COMPANIES) throw new FeatureError(409, "watch_limit");
    const company = await db.company.findUnique({ where: { id: companyId } });
    const typed = companyName && companyName !== company.name ? companyName : null;
    const watch = existingWatch ?? (await db.watchedCompany.create({ data: { userId: user.id, companyId, displayName: typed } }));
    for (const s of newOnes) {
      await assertSourceRoom(db, { userId: user.id, companyId });
      await assertGenericRoom(db, { userId: user.id, source: s });
      await db.sourceWatch.upsert({
        where: { userId_sourceId: { userId: user.id, sourceId: s.id } },
        create: { userId: user.id, sourceId: s.id, label },
        update: { hidden: false, paused: false, ...(label ? { label } : {}) },
      });
    }
    return { company, sources: newOnes, watch };
  }, RUN_TX);
  let result;
  try {
    result = await run();
  } catch (err) {
    // A concurrent add created one of these sources first (unique (platform, platformKey) or url): once more.
    if (err?.code !== "P2002") throw err;
    result = await run();
  }
  for (const s of result.sources) await syncSourceActivity(s.id);
  const { checkRunId, matchWorkItemId } = await startManualRun({ userId: user.id, sourceIds: result.sources.map((s) => s.id), companyId: result.company.id, matchWatch: true });
  const facts = await enqueueFirstFacts({ companyId: result.company.id, userId: user.id }).catch((err) => {
    logger.warn("research", "facts first enqueue failed", { companyId: result.company.id, error: String(err?.message ?? err) });
    return null;
  });
  const fresh = await prisma.companySource.findMany({ where: { id: { in: result.sources.map((s) => s.id) } } });
  const sources = result.sources.map((s) => fresh.find((f) => f.id === s.id)).map((s) => ({ id: s.id, url: s.url, platform: s.platform, status: s.status, label: label ?? s.label }));
  const c = result.company;
  const w = result.watch;
  return {
    company: { id: c.id, name: w.displayName || c.name, sharedName: c.name, sector: c.sector, pension: c.pension, website: c.website, hqCity: c.hqCity, hqState: c.hqState },
    source: sources[0],
    sources,
    watch: { isTarget: w.isTarget, notes: w.notes, displayName: w.displayName, addedAt: w.addedAt },
    firstCheckRunId: checkRunId,
    matchWorkItemId,
    factsWorkItemId: facts?.id ?? null,
  };
}
