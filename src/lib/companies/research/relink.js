/**
 * F3: find a fresh link (P2-4 F3 as amended by V1-19, V1-20, ENG-P2-20, SEC-P2-8, SEC-P2-17).
 * Offered only on BROKEN, OUTDATED, PLATFORM_CHANGED and NEEDS_BROWSER pages the caller watches.
 * Candidates are verified like F1 hiring pages: from `sources` (or a link on the company's verified
 * domain, fetched by our guard) **and** a passing probe, stored as the caller's DONE `source.probe`
 * items. Confirming always goes through the existing `POST /api/sources/:id/replace {probeWorkItemId}`.
 */
import prisma from "../../db.js";
import { WorkError } from "../../jobs/queue.js";
import { FeatureError } from "../../catalog/error-codes.js";
import { PRIORITY, WORK_TYPES } from "../../catalog/index.js";
import relinkSchema from "../../ai/schemas/source-relink.js";
import { canonicalUrl } from "../../url-canon.js";
import { politeFetch } from "../../sources/fetcher.js";
import { probeSource } from "../../sources/probe.js";
import { assertRobotsAllowed } from "../../sources/robots.js";
import { CAPS, NAME_MISMATCH_BELOW, PROVENANCE, bindRelinkCandidates, capText, indexSources, nameOverlap, storableSources } from "./verify.js";
import { companyDomainFor, pageLinks, sameHiringPage } from "./domain.js";
import { assertBudgetAtEnqueue, assertBudgetAtRun, enqueueRateLimited, gatherAndExtract, probeAndStore, toWorkError } from "./common.js";

export const FEATURE = "source.relink";
/** Source statuses that offer "Find fresh link" (V1-19). */
export const RELINK_STATUSES = Object.freeze(["BROKEN", "OUTDATED", "PLATFORM_CHANGED", "NEEDS_BROWSER"]);

const SYSTEM = [
  "You help a job seeker find the current official job-openings page of an employer whose old hiring page stopped working.",
  "Use web_search and web_fetch. Prefer the employer's own careers page and the job boards it links to.",
  "Never use LinkedIn, Indeed or Glassdoor.",
].join(" ");
const GATHER = "The employer's old hiring page (the first of its sourceUrls in the request) no longer works. Find where the employer lists its job openings now. Fetch its careers page to confirm.";
const EXTRACT = [
  "From the research documents, list up to five URLs where the employer in the request now lists its job openings.",
  "Use only URLs that appear in the documents or in your research; never invent or guess one. Don't list the old page.",
  "reason: one short plain sentence on why this is the employer's page. sourceUrl: the document that shows it, or null.",
].join(" ");

async function requireWatchedSource(userId, sourceId) {
  const w = typeof sourceId === "string" && sourceId.length <= 64 ? await prisma.sourceWatch.findFirst({ where: { userId, sourceId, hidden: false } }) : null;
  if (!w) throw new FeatureError(404, "not_found", "That hiring page isn't in your list.");
  return prisma.companySource.findUnique({ where: { id: sourceId }, include: { company: true } });
}

/**
 * POST /api/sources/:id/relink → enqueue `source.relink` (watch, status, budget, 10/hour, dedupe).
 * @param {{id:string}} user
 * @param {string} sourceId
 * @returns {Promise<{workItemId:string}>}
 * @throws {FeatureError} 404 not_found, 409 relink_not_offered, 403 research_unavailable, 429 rate_limited
 */
export async function enqueueRelink(user, sourceId) {
  const source = await requireWatchedSource(user.id, sourceId);
  if (!RELINK_STATUSES.includes(source.status)) throw new FeatureError(409, "relink_not_offered");
  await assertBudgetAtEnqueue(user.id, FEATURE);
  const r = await enqueueRateLimited({ type: WORK_TYPES.SOURCE_RELINK, userId: user.id, payload: { sourceId }, dedupeKey: `relink:${user.id}:${sourceId}`, priority: PRIORITY.RELINK });
  return { workItemId: r.id };
}

async function domainLinks(company, { fetcher, signal }) {
  if (!company.domain || !company.website || companyDomainFor(company.website) !== company.domain) return [];
  try {
    await assertRobotsAllowed(company.website, { signal, fetcher });
    const res = await fetcher(company.website, { signal, accept: "html" });
    if (res.status < 200 || res.status >= 300 || companyDomainFor(res.url ?? company.website) !== company.domain) return [];
    return pageLinks(res.text, res.url ?? company.website);
  } catch {
    return [];
  }
}

/**
 * The `source.relink` handler body.
 * @param {{id:string, payload:{sourceId:string}, requestedById:string}} item
 * @param {{signal?:AbortSignal, deadlineAt:number, progress?:Function}} ctx
 * @param {{probe?:Function, fetcher?:Function}} [deps]
 * @returns {Promise<object>} see the report's §2 API
 */
export async function runRelink(item, ctx, { probe = probeSource, fetcher = politeFetch } = {}) {
  const userId = item.requestedById;
  const sourceId = item.payload?.sourceId;
  const w = userId && typeof sourceId === "string" ? await prisma.sourceWatch.findFirst({ where: { userId, sourceId, hidden: false } }) : null;
  if (!w) throw new WorkError("not_found", "That hiring page isn't in your list any more.");
  const source = await prisma.companySource.findUnique({ where: { id: sourceId }, include: { company: { include: { sources: { select: { id: true, url: true } } } } } });
  if (!source) throw new WorkError("not_found", "That hiring page isn't in your list any more.");
  await assertBudgetAtRun(userId, FEATURE);
  const company = source.company;
  const sourceUrls = [source.url, ...company.sources.filter((s) => s.id !== source.id).map((s) => s.url)].slice(0, 10);
  const fields = { company: { name: company.name, normalizedName: company.normalizedName, domain: company.domain ?? undefined, website: company.website ?? undefined, hqCity: company.hqCity ?? undefined, hqState: company.hqState ?? undefined, sourceUrls } };
  let g;
  try {
    g = await gatherAndExtract({
      feature: FEATURE, userId, schema: relinkSchema, system: SYSTEM, gatherInstructions: GATHER, extractInstructions: EXTRACT,
      fields, deadlineAt: ctx.deadlineAt, signal: ctx.signal, subjectId: source.id, progress: ctx.progress,
    });
  } catch (err) {
    throw toWorkError(err);
  }
  const index = indexSources(g.research.sources);
  const candidates = bindRelinkCandidates(g.json?.candidates ?? [], index, { excludeCanonical: [canonicalUrl(source.url)].filter(Boolean) });
  if (candidates.some((c) => !c.origin)) {
    const links = await domainLinks(company, { fetcher, signal: ctx.signal });
    for (const c of candidates) {
      if (c.origin) continue;
      const hit = links.find((l) => sameHiringPage(l, { url: c.canonical }));
      if (hit) Object.assign(c, { origin: "domain", url: hit });
    }
  }
  await ctx.progress?.({ stage: "probe" });
  const toProbe = candidates.filter((c) => c.origin);
  const probes = await probeAndStore({ userId, urls: toProbe.map((c) => c.url), via: FEATURE, parentId: item.id, signal: ctx.signal, deadlineAt: ctx.deadlineAt, probe });
  await ctx.progress?.({ stage: "verify" });
  const out = [];
  for (const c of candidates) {
    const view = { url: c.origin ? c.url : null, host: c.host, reason: c.reason, platform: null, platformKey: null, jobCount: null, sampleTitles: [], verified: false, provenance: null, probeWorkItemId: null, whyNot: null, probeError: null, probeMessage: null, nameMismatch: null };
    if (!c.origin) {
      out.push({ ...view, whyNot: "not_in_sources" });
      continue;
    }
    const p = probes.find((r) => r.url === c.url);
    if (!p?.result) {
      out.push({ ...view, whyNot: p?.skipped ?? "probe_quota" });
      continue;
    }
    const r = p.result;
    if (!r.ok) {
      out.push({ ...view, whyNot: "probe_failed", probeError: typeof r.errorCode === "string" ? r.errorCode : "network", probeMessage: capText(r.message, 200) });
      continue;
    }
    Object.assign(view, { platform: r.platform, platformKey: r.platformKey, jobCount: Number.isFinite(r.jobCount) ? r.jobCount : null, sampleTitles: (r.sampleTitles ?? []).slice(0, 3).map((t) => capText(t, CAPS.title)).filter(Boolean) });
    view.nameMismatch = nameOverlap(company.name, r.companyNameGuess) < NAME_MISMATCH_BELOW ? capText(r.companyNameGuess, CAPS.name) : null;
    const existing = await prisma.companySource.findFirst({ where: { OR: [{ platform: r.platform, platformKey: r.platformKey }, { url: r.canonicalUrl }] }, select: { id: true, companyId: true } });
    if (existing?.id === source.id) view.whyNot = "same_page";
    else if (existing && existing.companyId !== company.id) view.whyNot = "other_company";
    else if (r.platform === "GENERIC_HTML" && (!company.domain || companyDomainFor(r.canonicalUrl) !== company.domain)) view.whyNot = "off_domain";
    if (!view.whyNot) Object.assign(view, { verified: true, provenance: PROVENANCE.MEASURED, probeWorkItemId: p.probeWorkItemId });
    out.push(view);
  }
  const cited = out.map((c) => c.url).filter(Boolean);
  return {
    version: 1,
    sourceId: source.id,
    companyId: company.id,
    candidates: out,
    foundNothing: !out.some((c) => c.verified),
    sources: storableSources(g.research.sources.filter((s) => cited.includes(s.url)), cited),
    incomplete: Boolean(g.research.hiddenToolResults) || g.research.toolErrors.length > 0,
  };
}
