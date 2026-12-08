/**
 * F2: company facts (P2-4 F2 as amended by V1-14..V1-18, V1-20, SEC-P2-1/2/3/7/14/18/22, ENG-P2-16/17).
 *
 * Lifecycle:
 * - **First facts** run once, right after a company is created by an add. They are charged to the
 *   adder, never to background spend. If the adder can't cover the reservation, only the deterministic
 *   signals run, `factsStatus` stays NONE, and any watcher with budget sees "Research facts".
 * - **Research facts** (never researched yet) and **Recheck** need the caller's watch (admins exempt)
 *   and budget ≥ the reservation. Recheck is limited to once per 24 h per company in the database
 *   (`factsRecheckAt`) plus the `company.facts:{id}` dedupe; "Research facts" doesn't use that limit.
 * - **Applying** a verified result: UNKNOWN → value applies automatically; value → same value
 *   refreshes the citation; value → a different value becomes `factsProposalJson`, which only an
 *   admin applies. Measured values are never overwritten by research. `factsPrevJson` keeps the
 *   facts a change replaced. A user-triggered run writes `AdminAudit` `company.facts_recheck`.
 *
 * `factsJson` (version 1) stores only verified fields, URLs and quotes (≤ 300 chars, ≤ 20 sources):
 * `{version, researchedAt, mode, fields:{[field]:{value, provenance, quote, sourceUrl, sourceHost, basis?}},
 *   lowConfidence:[…], sources:[{url,title}], domain, ein, incomplete}`.
 */
import { limitsApply } from "../../auth/limit-policy.js";
import prisma from "../../db.js";
import { Prisma } from "../../../generated/prisma/client.ts";
import { WorkError, enqueue, withUserWorkLock } from "../../jobs/queue.js";
import { FeatureError } from "../../catalog/error-codes.js";
import { PRIORITY, WORK_TYPES } from "../../catalog/index.js";
import { checkResearchBudget } from "../../ai/research.js";
import factsSchema from "../../ai/schemas/company-facts.js";
import { politeFetch } from "../../sources/fetcher.js";
import { hostOf } from "../../url-canon.js";
import { PROVENANCE, capText, storableSources, verifyFacts } from "./verify.js";
import { companyDomainFor, verifyDomain } from "./domain.js";
import { einsFromSources, federalSignal, governmentDomainSignal, propublicaSignal } from "./signals.js";
import { assertBudgetAtEnqueue, gatherAndExtract, toWorkError } from "./common.js";

export const FEATURE = "company.facts";
export const FACTS_VERSION = 1;
/** Recheck limit per company (V1-18, SEC-P2-14). */
export const RECHECK_INTERVAL_MS = 24 * 3_600_000;
/** Columns facts research may write. `retirementSystem` and `ein` live in factsJson (and `ein`'s own column). */
export const COLUMN_FIELDS = Object.freeze(["sector", "pension", "website", "hqCity", "hqState"]);
const ALL_FIELDS = Object.freeze([...COLUMN_FIELDS, "retirementSystem"]);
const UNKNOWN = { sector: "UNKNOWN", pension: "UNKNOWN" };

const SYSTEM = [
  "You research facts about a US employer for a job seeker: its sector (government, education, nonprofit, public or private company),",
  "whether it offers a defined-benefit pension (and which retirement system), its website and its headquarters city and state.",
  "Prefer the employer's own website, government sites and retirement-system sites. Fetch the pages you rely on.",
  "A 401(k), 403(b) or 457(b) plan is not a pension. Never use LinkedIn, Indeed or Glassdoor.",
].join(" ");
const GATHER = "Research the employer in the request. Fetch its official About, Benefits or Careers pages and any government or retirement-system page that names it. Then summarise the facts you found and where.";
const EXTRACT = [
  "From the research documents, list facts about the employer in the request.",
  "Each fact needs sourceUrl: the URL of the document it comes from (exactly as given), and evidence: an exact quote of at least 8 words copied from that document.",
  "Only state a pension (DEFINED_BENEFIT or HYBRID) when the quote says pension or names the retirement system. Omit facts you can't quote.",
].join(" ");

function dedupeKey(companyId) {
  return `company.facts:${companyId}`;
}

/**
 * After an add created a company: enqueue its first facts, charged to the adder (V1-18). A no-op when the
 * company already has facts or an attempt (factsJson set, researched, or an active facts item).
 * If the adder can't cover the reservation, the item runs the deterministic signals only.
 * Never throws for an expected condition; callers ignore failures.
 * @param {{companyId:string, userId:string}} input
 * @returns {Promise<{id:string, deduped:boolean, mode:"first"|"signals"}|null>}
 */
export async function enqueueFirstFacts({ companyId, userId }) {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { factsJson: true, factsResearchedAt: true, factsStatus: true } });
  if (!company || company.factsJson !== null || company.factsResearchedAt || company.factsStatus !== "NONE") return null;
  const budget = await checkResearchBudget(userId, FEATURE);
  const mode = budget.allowed ? "first" : "signals";
  const r = await enqueue(WORK_TYPES.COMPANY_FACTS, { companyId, mode, payerId: userId }, { dedupeKey: dedupeKey(companyId), requestedById: userId, userInitiated: false, priority: PRIORITY.FACTS });
  return { ...r, mode };
}

async function requireWatchOrAdmin(user, companyId) {
  if (typeof companyId !== "string" || !companyId || companyId.length > 64) throw new FeatureError(404, "not_found", "We couldn't find that company in your list.");
  const watch = await prisma.watchedCompany.findUnique({ where: { userId_companyId: { userId: user.id, companyId } } });
  if (!watch && user.role !== "ADMIN") throw new FeatureError(404, "not_found", "We couldn't find that company in your list.");
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) throw new FeatureError(404, "not_found", "We couldn't find that company in your list.");
  return { company, watch };
}

/**
 * POST /api/companies/:id/facts/recheck. Never researched → "research" (no 24 h limit); otherwise
 * "recheck" (24 h per company, DB-enforced). Both are charged to the caller.
 * @param {{id:string, role:string}} user
 * @param {string} companyId
 * @returns {Promise<{workItemId:string, mode:"research"|"recheck"}>}
 * @throws {FeatureError} 404 not_found, 403 research_unavailable, 429 facts_recheck_too_soon, 409 check_in_progress
 */
export async function requestFactsResearch(user, companyId) {
  const { company } = await requireWatchOrAdmin(user, companyId);
  await assertBudgetAtEnqueue(user.id, FEATURE);
  const mode = company.factsResearchedAt ? "recheck" : "research";
  const r = await withUserWorkLock(user.id, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Company" WHERE "id" = ${companyId} FOR UPDATE`;
    const active = await tx.workItem.findFirst({ where: { dedupeKey: dedupeKey(companyId), status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true, requestedById: true } });
    if (active) {
      if (active.requestedById === user.id) return { id: active.id };
      throw new FeatureError(409, "check_in_progress", "Facts research for this company is already running. Check back in a minute.");
    }
    if (mode === "recheck") {
      const fresh = await tx.company.findUnique({ where: { id: companyId }, select: { factsRecheckAt: true } });
      const since = Date.now() - RECHECK_INTERVAL_MS;
      // Admins: no 24 h recheck limit (limit-policy.js); the dedupe key still prevents parallel runs.
      if (limitsApply(user) && fresh.factsRecheckAt && fresh.factsRecheckAt.getTime() > since) {
        const retryAfter = Math.ceil((fresh.factsRecheckAt.getTime() - since) / 1000);
        throw new FeatureError(429, "facts_recheck_too_soon", undefined, { retryAfter, availableAt: new Date(fresh.factsRecheckAt.getTime() + RECHECK_INTERVAL_MS).toISOString() });
      }
      await tx.company.update({ where: { id: companyId }, data: { factsRecheckAt: new Date() } });
    }
    return enqueue(WORK_TYPES.COMPANY_FACTS, { companyId, mode, payerId: user.id }, { dedupeKey: dedupeKey(companyId), requestedById: user.id, priority: PRIORITY.FACTS, tx });
  });
  return { workItemId: r.id, mode };
}

function columnValue(company, field) {
  const v = company[field];
  if (field in UNKNOWN) return v === UNKNOWN[field] ? null : v;
  return v ?? null;
}

function snapshot(company) {
  return Object.fromEntries(COLUMN_FIELDS.map((f) => [f, columnValue(company, f)]));
}

function entryFrom(f) {
  return {
    value: f.value,
    provenance: f.provenance,
    quote: f.quote ? capText(f.quote, 300) : null,
    sourceUrl: f.sourceUrl ?? null,
    sourceHost: f.sourceUrl ? hostOf(f.sourceUrl) : null,
    ...(f.basis ? { basis: f.basis } : {}),
  };
}

/**
 * Decide, field by field, what a verified result does (V1-18). Pure.
 * @param {{current:Record<string, string|null>, currentFields:Record<string, {provenance:string}>, incoming:Array<{field:string, value:string, provenance:string}>}} input
 *   `current`: column values (null = unknown) plus retirementSystem from factsJson.
 * @returns {{apply:object[], propose:Array<{field:string, from:string, to:string, entry:object}>, ignored:Array<{field:string, reason:string}>}}
 */
export function planFactChanges({ current, currentFields, incoming }) {
  const apply = [];
  const propose = [];
  const ignored = [];
  const seen = new Set();
  // Measured first, so a later cited claim for the same field is judged against it.
  const ordered = [...incoming].sort((a, b) => (a.provenance === PROVENANCE.MEASURED ? -1 : 0) - (b.provenance === PROVENANCE.MEASURED ? -1 : 0));
  for (const f of ordered) {
    if (!ALL_FIELDS.includes(f.field) || seen.has(f.field)) continue;
    seen.add(f.field);
    const now = current[f.field] ?? null;
    const measuredNow = currentFields?.[f.field]?.provenance === PROVENANCE.MEASURED;
    if (f.provenance === PROVENANCE.MEASURED) {
      apply.push(f);
    } else if (measuredNow && now !== null) {
      ignored.push({ field: f.field, reason: "measured" });
    } else if (now === null || now === f.value) {
      apply.push(f);
    } else {
      propose.push({ field: f.field, from: now, to: f.value, entry: entryFrom(f) });
    }
  }
  return { apply, propose, ignored };
}

/**
 * The `company.facts` handler body.
 * @param {{id:string, payload:{companyId:string, mode:"first"|"signals"|"research"|"recheck", payerId?:string}, requestedById:string|null}} item
 * @param {{signal?:AbortSignal, deadlineAt:number, progress?:Function}} ctx
 * @param {{fetcher?:Function}} [deps] test seam for politeFetch (ProPublica, domain check)
 * @returns {Promise<{companyId:string, mode:string, status:string, applied:string[], proposed:string[], lowConfidence:number, signalsOnly:boolean}>}
 */
export async function runCompanyFacts(item, ctx, { fetcher = politeFetch } = {}) {
  const { companyId } = item.payload ?? {};
  let mode = item.payload?.mode ?? "first";
  const payerId = item.payload?.payerId ?? item.requestedById ?? null;
  const company = await prisma.company.findUnique({ where: { id: companyId ?? "" }, include: { sources: { select: { url: true, platform: true, platformKey: true, status: true } } } });
  if (!company) throw new WorkError("not_found", "That company no longer exists.");
  const before = snapshot(company);
  const prevJson = company.factsJson && typeof company.factsJson === "object" ? company.factsJson : null;
  const prevFields = prevJson?.fields ?? {};
  const current = { ...before, retirementSystem: prevFields.retirementSystem?.value ?? null };

  // Deterministic signals first (V1-15): no AI, no model text.
  const signals = [...federalSignal(company)];
  let ein = company.ein ?? null;
  const pre = await propublicaSignal({ eins: ein ? [ein] : [], name: company.name, normalizedName: company.normalizedName, hqState: company.hqState }, { fetcher, signal: ctx.signal });
  let nonprofit = pre.signal;

  // Who pays (V1-18): never background. A $0 adder gets the signals only.
  let canResearch = mode !== "signals" && Boolean(payerId);
  if (canResearch) {
    const b = await checkResearchBudget(payerId, FEATURE);
    if (!b.allowed) {
      if (mode === "first") canResearch = false;
      else throw new WorkError("research_unavailable", "You've used today's AI allowance, so research couldn't run. It resets at midnight Pacific.");
    }
  }
  if (!canResearch) mode = "signals";

  let research = null;
  let verified = { verified: [], lowConfidence: [], rejected: [] };
  let domain = company.domain ?? null;
  let aiError = null;
  if (canResearch) {
    const sourceUrls = company.sources.map((s) => s.url).slice(0, 10);
    const fields = { company: { name: company.name, normalizedName: company.normalizedName, domain: company.domain ?? undefined, website: company.website ?? undefined, hqCity: company.hqCity ?? undefined, hqState: company.hqState ?? undefined, sourceUrls } };
    const hintDocs = !nonprofit && pre.hints.length ? [{ label: "nonprofit-registry-search", text: JSON.stringify(pre.hints) }] : [];
    try {
      const g = await gatherAndExtract({
        feature: FEATURE, userId: payerId, schema: factsSchema, system: SYSTEM, gatherInstructions: GATHER, extractInstructions: EXTRACT,
        fields, deadlineAt: ctx.deadlineAt, signal: ctx.signal, subjectId: company.id, extraDocuments: hintDocs, progress: ctx.progress,
      });
      research = g.research;
      await ctx.progress?.({ stage: "verify" });
      // Domain (V1-16): only through a verified source URL or our own guarded fetch linking to one.
      if (!domain) {
        const facts = Array.isArray(g.json?.facts) ? g.json.facts : [];
        const claimed = facts.filter((f) => f.field === "website" && typeof f.value === "string").map((f) => f.value);
        const fetchedPages = research.sources.filter((s) => s.fetched && companyDomainFor(s.url)).map((s) => s.url);
        const companySources = company.sources.filter((s) => s.status !== "INACTIVE");
        const d = await verifyDomain({ pageUrls: [...claimed, ...fetchedPages], companySources, fetcher, signal: ctx.signal }).catch(() => ({ domain: null }));
        domain = d.domain ?? null;
      }
      verified = verifyFacts(g.json?.facts ?? [], research.sources, { verifiedDomain: domain });
      if (!nonprofit) {
        const hqState = verified.verified.find((f) => f.field === "hqState")?.value ?? company.hqState ?? null;
        const post = await propublicaSignal({ eins: einsFromSources(research.sources), name: company.name, normalizedName: company.normalizedName, hqState }, { fetcher, signal: ctx.signal });
        nonprofit = post.signal;
      }
    } catch (err) {
      aiError = toWorkError(err);
    }
  }
  if (nonprofit) {
    signals.push({ field: "sector", value: "NONPROFIT", provenance: nonprofit.provenance, sourceUrl: nonprofit.sourceUrl, basis: nonprofit.basis, quote: null });
    ein = nonprofit.ein;
  }
  signals.push(...governmentDomainSignal(domain));

  // A failed recheck keeps the old facts and says so (P2-4 F2): nothing is written but the error.
  if (aiError && (mode === "recheck" || mode === "research")) throw aiError;

  const incoming = [...signals, ...verified.verified];
  const plan = planFactChanges({ current, currentFields: prevFields, incoming });
  const fields = { ...prevFields };
  for (const f of plan.apply) fields[f.field] = entryFrom(f);
  const cited = Object.values(fields).map((f) => f.sourceUrl).filter(Boolean);
  const ranAi = Boolean(research) && !aiError;
  const now = new Date();
  const factsJson = {
    version: FACTS_VERSION,
    researchedAt: ranAi ? now.toISOString() : prevJson?.researchedAt ?? null,
    mode,
    fields,
    lowConfidence: ranAi ? verified.lowConfidence.map((l) => ({ field: l.field, value: l.value, provenance: PROVENANCE.AI_JUDGMENT, quote: capText(l.quote, 300), sourceUrl: l.sourceUrl, sourceHost: l.sourceHost, reason: l.reason })) : prevJson?.lowConfidence ?? [],
    sources: ranAi ? storableSources(research.sources, cited) : prevJson?.sources ?? [],
    domain,
    ein,
    incomplete: ranAi ? Boolean(research.hiddenToolResults) || research.toolErrors.length > 0 : false,
  };
  const data = { factsJson };
  for (const f of plan.apply) {
    if (COLUMN_FIELDS.includes(f.field)) data[f.field] = f.value;
  }
  if (domain && !company.domain) data.domain = domain;
  if (ein && ein !== company.ein) data.ein = ein;
  const changed = plan.apply.some((f) => current[f.field] !== null && current[f.field] !== f.value) || plan.propose.length > 0;
  if (prevJson && (changed || ranAi)) data.factsPrevJson = prevJson;
  if (plan.propose.length) data.factsProposalJson = { createdAt: now.toISOString(), requestedById: payerId, mode, fields: plan.propose.map((p) => ({ field: p.field, from: p.from, to: p.to, ...p.entry })) };
  let status;
  if (ranAi) {
    status = factsJson.incomplete ? "PARTIAL" : "DONE";
    data.factsResearchedAt = now;
  } else if (aiError) status = "FAILED";
  else status = company.factsResearchedAt ? company.factsStatus : "NONE";
  data.factsStatus = status;

  await prisma.$transaction(async (db) => {
    await db.company.update({ where: { id: company.id }, data });
    if (mode === "recheck" || mode === "research") {
      const after = { ...before };
      for (const f of plan.apply) if (COLUMN_FIELDS.includes(f.field)) after[f.field] = f.value;
      await db.adminAudit.create({
        data: {
          actorId: payerId, action: "company.facts_recheck", targetType: "Company", targetId: company.id,
          detailJson: { mode, before, after, proposed: plan.propose.map((p) => ({ field: p.field, from: p.from, to: p.to })), sourceUrls: factsJson.sources.map((s) => s.url) },
        },
      });
    }
  });
  if (aiError) throw aiError; // first facts: signals were stored, the item still reports the AI failure
  return {
    companyId: company.id,
    mode,
    status,
    applied: plan.apply.map((f) => f.field),
    proposed: plan.propose.map((p) => p.field),
    lowConfidence: factsJson.lowConfidence.length,
    signalsOnly: !ranAi,
  };
}

function rowsFrom(fields) {
  return ALL_FIELDS.filter((f) => fields?.[f]).map((f) => ({ field: f, ...fields[f] }));
}

/**
 * The facts and research parts of GET /api/companies/:id (Rendering contract: provenance from the
 * server enum; quotes ≤ 300; links only from stored verified URLs).
 * @param {{id:string, role:string}} user
 * @param {string} companyId the caller may read (checked by getCompanyDetail first)
 * @returns {Promise<object>} see the report's §2 API
 */
export async function getCompanyFacts(user, companyId) {
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return null;
  const json = company.factsJson && typeof company.factsJson === "object" ? company.factsJson : null;
  const watch = await prisma.watchedCompany.findUnique({ where: { userId_companyId: { userId: user.id, companyId } }, select: { id: true } });
  const active = await prisma.workItem.findFirst({ where: { dedupeKey: dedupeKey(companyId), status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true, requestedById: true } });
  const allowedUser = Boolean(watch) || user.role === "ADMIN";
  const budget = allowedUser ? await checkResearchBudget(user.id, FEATURE) : { allowed: false };
  const recheckAvailableAt = company.factsRecheckAt ? new Date(company.factsRecheckAt.getTime() + RECHECK_INTERVAL_MS) : null;
  const researched = Boolean(company.factsResearchedAt);
  const free = allowedUser && !active && budget.allowed;
  const proposal = company.factsProposalJson && typeof company.factsProposalJson === "object" ? company.factsProposalJson : null;
  const prev = company.factsPrevJson && typeof company.factsPrevJson === "object" ? company.factsPrevJson : null;
  return {
    status: company.factsStatus,
    researchedAt: company.factsResearchedAt,
    rows: rowsFrom(json?.fields),
    lowConfidence: Array.isArray(json?.lowConfidence) ? json.lowConfidence : [],
    sources: Array.isArray(json?.sources) ? json.sources : [],
    domain: company.domain ?? null,
    ein: company.ein ?? null,
    incomplete: Boolean(json?.incomplete),
    inProgress: Boolean(active),
    workItemId: active && active.requestedById === user.id ? active.id : null,
    actions: {
      research: free && !researched,
      recheck: free && researched && (!recheckAvailableAt || recheckAvailableAt.getTime() <= Date.now()),
      recheckAvailableAt: researched && recheckAvailableAt && recheckAvailableAt.getTime() > Date.now() ? recheckAvailableAt.toISOString() : null,
      budgetOk: Boolean(budget.allowed),
    },
    proposal: proposal ? { createdAt: proposal.createdAt ?? null, fields: Array.isArray(proposal.fields) ? proposal.fields : [], pendingAdmin: true } : null,
    previous: prev ? { researchedAt: prev.researchedAt ?? null, rows: rowsFrom(prev.fields) } : null,
  };
}

/**
 * Admin: apply or dismiss a company's pending facts proposal (V1-18). Measured values are never overwritten.
 * @param {{id:string}} admin
 * @param {string} companyId
 * @param {{action:"apply"|"dismiss", fields?:string[]}} input `fields` limits apply to some fields (default all)
 * @returns {Promise<{applied:string[], dismissed:boolean, company:object}>}
 * @throws {FeatureError} 404 not_found, 409 invalid_input (no proposal)
 */
export async function applyFactsProposal(admin, companyId, { action, fields: only = null }) {
  return prisma.$transaction(async (db) => {
    await db.$queryRaw`SELECT "id" FROM "Company" WHERE "id" = ${companyId} FOR UPDATE`;
    const company = await db.company.findUnique({ where: { id: companyId } });
    if (!company) throw new FeatureError(404, "not_found", "That company doesn't exist.");
    const proposal = company.factsProposalJson && typeof company.factsProposalJson === "object" ? company.factsProposalJson : null;
    const pending = Array.isArray(proposal?.fields) ? proposal.fields : [];
    if (pending.length === 0) throw new FeatureError(409, "invalid_input", "There's no pending change for this company. Refresh the page.");
    const before = snapshot(company);
    if (action === "dismiss") {
      await db.company.update({ where: { id: companyId }, data: { factsProposalJson: Prisma.DbNull } });
      await db.adminAudit.create({ data: { actorId: admin.id, action: "company.facts_proposal_dismiss", targetType: "Company", targetId: companyId, detailJson: { proposal: pending.map((p) => ({ field: p.field, from: p.from, to: p.to })) } } });
      return { applied: [], dismissed: true, company: before };
    }
    const json = company.factsJson && typeof company.factsJson === "object" ? company.factsJson : { version: FACTS_VERSION, fields: {} };
    const fields = { ...(json.fields ?? {}) };
    const data = {};
    const applied = [];
    const rest = [];
    for (const p of pending) {
      if (!ALL_FIELDS.includes(p.field)) continue;
      if (only && !only.includes(p.field)) {
        rest.push(p);
        continue;
      }
      if (fields[p.field]?.provenance === PROVENANCE.MEASURED) continue;
      fields[p.field] = { value: p.to, provenance: p.provenance ?? PROVENANCE.CITED, quote: p.quote ?? null, sourceUrl: p.sourceUrl ?? null, sourceHost: p.sourceHost ?? null };
      if (COLUMN_FIELDS.includes(p.field)) data[p.field] = p.to;
      applied.push(p.field);
    }
    data.factsJson = { ...json, fields };
    data.factsPrevJson = company.factsJson ?? undefined;
    data.factsProposalJson = rest.length ? { ...proposal, fields: rest } : Prisma.DbNull;
    const updated = await db.company.update({ where: { id: companyId }, data });
    await db.adminAudit.create({ data: { actorId: admin.id, action: "company.facts_proposal_apply", targetType: "Company", targetId: companyId, detailJson: { before, after: snapshot(updated), applied } } });
    return { applied, dismissed: false, company: snapshot(updated) };
  });
}
