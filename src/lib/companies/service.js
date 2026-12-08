/**
 * Companies a user watches (plan §8, Brief v1 changes 6 and 30; SEC-2, ENG-2, ENG-17).
 * Companies and sources are shared; dedupe is by source only (`(platform, platformKey)` or the
 * canonical URL), never by name. The shared `Company.name` comes from the probe; the name a user
 * types is stored per user as `WatchedCompany.displayName`. Every read is scoped to the caller's
 * watch list (admins may read any company).
 */
import { limitsApply } from "../auth/limit-policy.js";
import prisma from "../db.js";
import { enqueue } from "../jobs/queue.js";
import { FeatureError } from "../catalog/error-codes.js";
import { PRIORITY, WORK_TYPES } from "../catalog/index.js";
import { MAX_WATCHED_COMPANIES } from "../limits.js";
import { assertGenericRoom, assertSourceRoom, findOrCreateSource, flagFor, latestChecks, loadProbeForUser, startManualRun, syncSourceActivity } from "../sources/watch.js";
import { RUN_TX } from "../timeouts.js";
import { enqueueFirstFacts } from "./research/facts.js";

const STATUS_RANK = { OK: 0, PENDING: 1, INACTIVE: 1, NEEDS_ATTENTION: 3, BLOCKED: 3, NEEDS_BROWSER: 3, OUTDATED: 4, PLATFORM_CHANGED: 4, BROKEN: 5 };
const PAGE_SIZE = 50;

function publicCompany(c, watch) {
  return { id: c.id, name: watch?.displayName || c.name, sharedName: c.name, sector: c.sector, pension: c.pension, website: c.website, hqCity: c.hqCity, hqState: c.hqState };
}

function publicWatch(w) {
  return w ? { isTarget: w.isTarget, notes: w.notes, displayName: w.displayName, addedAt: w.addedAt } : null;
}

/**
 * POST /api/companies: add a probed source and watch its company.
 * @param {{id:string, role:string}} user
 * @param {{probeWorkItemId:unknown, companyName?:string|null, label?:string|null, addAnyway?:boolean}} input validated strings
 * @returns {Promise<{company:object, source:object, watch:object, firstCheckRunId:string, matchWorkItemId:string}>}
 * @throws {FeatureError} probe_*, watch_limit, already_watching
 */
export async function addCompany(user, { probeWorkItemId, companyName = null, label = null, addAnyway = false }) {
  const probe = await loadProbeForUser(user, probeWorkItemId, { addAnyway });
  const result = await prisma.$transaction(async (db) => {
    let found;
    try {
      found = await findOrCreateSource(db, probe, { userId: user.id });
    } catch (err) {
      // A concurrent add created the same source first (unique (platform, platformKey) or url).
      if (err?.code !== "P2002") throw err;
      found = { source: await db.companySource.findFirst({ where: { OR: [{ platform: probe.platform, platformKey: probe.platformKey }, { url: probe.canonicalUrl }] } }), created: false };
    }
    if (found.created) {
      // Without a companyId, a new source means findOrCreateSource just created its company: record
      // the platform it was founded from (SEC-P2-3: the federal rule keys on it). Set once, here,
      // and never changed afterwards (the `null` guard; nothing else writes it).
      await db.company.updateMany({ where: { id: found.source.companyId, foundingPlatform: null }, data: { foundingPlatform: found.source.platform } });
    }
    const { source } = found;
    const existingWatch = await db.watchedCompany.findUnique({ where: { userId_companyId: { userId: user.id, companyId: source.companyId } } });
    const sourceWatch = await db.sourceWatch.findUnique({ where: { userId_sourceId: { userId: user.id, sourceId: source.id } } });
    if (existingWatch && sourceWatch && !sourceWatch.hidden) {
      throw new FeatureError(409, "already_watching", undefined, { companyId: source.companyId });
    }
    if (!existingWatch && limitsApply(user) && (await db.watchedCompany.count({ where: { userId: user.id } })) >= MAX_WATCHED_COMPANIES) {
      throw new FeatureError(409, "watch_limit");
    }
    if (existingWatch) await assertSourceRoom(db, { userId: user.id, companyId: source.companyId });
    await assertGenericRoom(db, { userId: user.id, source }); // R6: also a re-add of a hidden page
    const company = await db.company.findUnique({ where: { id: source.companyId } });
    const typed = companyName && companyName !== company.name ? companyName : null;
    const watch = existingWatch ?? (await db.watchedCompany.create({ data: { userId: user.id, companyId: company.id, displayName: typed } }));
    await db.sourceWatch.upsert({
      where: { userId_sourceId: { userId: user.id, sourceId: source.id } },
      create: { userId: user.id, sourceId: source.id, label },
      update: { hidden: false, paused: false, ...(label ? { label } : {}) },
    });
    return { company, source, watch };
  }, RUN_TX);
  await syncSourceActivity(result.source.id);
  const { checkRunId, matchWorkItemId } = await startManualRun({ userId: user.id, sourceIds: [result.source.id], companyId: result.company.id, matchWatch: true });
  await enqueueFirstFacts({ companyId: result.company.id, userId: user.id }).catch(() => null); // F2 first facts (Backend-Research); a no-op unless the company has no facts yet
  const source = await prisma.companySource.findUnique({ where: { id: result.source.id } });
  return {
    company: publicCompany(result.company, result.watch),
    source: { id: source.id, url: source.url, platform: source.platform, status: source.status, label: label ?? source.label },
    watch: publicWatch(result.watch),
    firstCheckRunId: checkRunId,
    matchWorkItemId,
  };
}

/**
 * POST /api/companies/:id/sources (FE-11): add another hiring page to a company the caller
 * watches. Same probe rules as addCompany; a probed source owned by another company → 409.
 * @param {{id:string, role:string}} user
 * @param {string} companyId
 * @param {{probeWorkItemId:unknown, label?:string|null, addAnyway?:boolean}} input
 * @returns {Promise<{source:object, firstCheckRunId:string, matchWorkItemId:string}>}
 */
export async function addCompanySource(user, companyId, { probeWorkItemId, label = null, addAnyway = false }) {
  const watch = typeof companyId === "string" ? await prisma.watchedCompany.findUnique({ where: { userId_companyId: { userId: user.id, companyId } } }) : null;
  if (!watch) throw new FeatureError(404, "not_found", "We couldn't find that company in your list.");
  const probe = await loadProbeForUser(user, probeWorkItemId, { addAnyway });
  const source = await prisma.$transaction(async (db) => {
    let found;
    try {
      found = await findOrCreateSource(db, probe, { userId: user.id, companyId });
    } catch (err) {
      if (err?.code !== "P2002") throw err;
      found = { source: await db.companySource.findFirst({ where: { OR: [{ platform: probe.platform, platformKey: probe.platformKey }, { url: probe.canonicalUrl }] } }) };
    }
    if (found.source.companyId !== companyId) throw new FeatureError(409, "source_belongs_to_other_company", undefined, { companyId: found.source.companyId });
    const existing = await db.sourceWatch.findUnique({ where: { userId_sourceId: { userId: user.id, sourceId: found.source.id } } });
    if (existing && !existing.hidden) throw new FeatureError(409, "already_watching", "You're already watching this hiring page.", { companyId });
    await assertSourceRoom(db, { userId: user.id, companyId });
    await assertGenericRoom(db, { userId: user.id, source: found.source }); // R6
    await db.sourceWatch.upsert({
      where: { userId_sourceId: { userId: user.id, sourceId: found.source.id } },
      create: { userId: user.id, sourceId: found.source.id, label },
      update: { hidden: false, paused: false, ...(label ? { label } : {}) },
    });
    return found.source;
  }, RUN_TX);
  await syncSourceActivity(source.id);
  const { checkRunId, matchWorkItemId } = await startManualRun({ userId: user.id, sourceIds: [source.id], companyId, matchWatch: true });
  const fresh = await prisma.companySource.findUnique({ where: { id: source.id } });
  return { source: { id: fresh.id, url: fresh.url, platform: fresh.platform, status: fresh.status, label: label ?? fresh.label }, firstCheckRunId: checkRunId, matchWorkItemId };
}

async function openMatchCounts(userId, companyIds) {
  if (companyIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw`
    SELECT s."companyId" AS "companyId", count(*)::int AS n
    FROM "JobMatch" m JOIN "JobPosting" p ON p."id" = m."postingId" JOIN "CompanySource" s ON s."id" = p."sourceId"
    JOIN "SourceWatch" w ON w."sourceId" = s."id" AND w."userId" = ${userId} AND w."hidden" = false
    WHERE m."userId" = ${userId} AND m."hidden" = false AND m."hiddenByUser" = false AND p."closedAt" IS NULL
      AND m."status" NOT IN ('REJECTED', 'DISMISSED') AND s."companyId" = ANY(${companyIds}::text[])
    GROUP BY s."companyId"`;
  return new Map(rows.map((r) => [r.companyId, r.n]));
}

/**
 * GET /api/companies: the caller's watch list.
 * @param {string} userId
 * @param {{filter?:"all"|"targets"|"attention", sector?:string|null, q?:string|null}} query
 * @returns {Promise<object[]>}
 */
export async function listCompanies(userId, { filter = "all", sector = null, q = null } = {}) {
  const watches = await prisma.watchedCompany.findMany({
    where: {
      userId,
      ...(filter === "targets" ? { isTarget: true } : {}),
      ...(sector ? { company: { sector } } : {}),
    },
    include: { company: { include: { sources: { include: { watches: { where: { userId } } } } } } },
    orderBy: { addedAt: "desc" },
  });
  const counts = await openMatchCounts(userId, watches.map((w) => w.companyId));
  const allMine = watches.flatMap((w) => w.company.sources.filter((s) => s.watches[0] && !s.watches[0].hidden));
  const latest = await latestChecks(allMine.map((s) => s.id));
  const needle = q ? q.toLowerCase() : null;
  const out = [];
  for (const w of watches) {
    const mine = w.company.sources.filter((s) => s.watches[0] && !s.watches[0].hidden);
    // Same rule as Today's flags (R2-2): a failed or incomplete latest check needs attention.
    const needsAttention = mine.some((s) => !s.watches[0].paused && !s.adminPausedAt && flagFor(s, { latest: latest.get(s.id) ?? null }));
    const worst = mine.reduce((acc, s) => {
      const st = s.watches[0].paused ? "PAUSED" : s.status;
      return (STATUS_RANK[st] ?? 0) > (STATUS_RANK[acc] ?? -1) ? st : acc;
    }, mine.length ? "OK" : "PENDING");
    const name = w.displayName || w.company.name;
    if (needle && !name.toLowerCase().includes(needle) && !w.company.name.toLowerCase().includes(needle)) continue;
    if (filter === "attention" && !needsAttention && (STATUS_RANK[worst] ?? 0) < 3) continue;
    out.push({ id: w.companyId, name, sector: w.company.sector, pension: w.company.pension, isTarget: w.isTarget, sourceCount: mine.length, worstStatus: worst, needsAttention, openMatches: counts.get(w.companyId) ?? 0 });
  }
  return out;
}

async function loadScopedCompany(user, companyId) {
  if (typeof companyId !== "string" || !companyId) throw new FeatureError(404, "not_found", "We couldn't find that company in your list.");
  const watch = await prisma.watchedCompany.findUnique({ where: { userId_companyId: { userId: user.id, companyId } } });
  if (!watch && user.role !== "ADMIN") throw new FeatureError(404, "not_found", "We couldn't find that company in your list.");
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) throw new FeatureError(404, "not_found", "We couldn't find that company in your list.");
  return { company, watch };
}

/**
 * GET /api/companies/:id (ENG-17): the company, its sources with status, last check, role count,
 * flag and the caller's watch, and the count of open postings.
 * @param {{id:string, role:string}} user
 * @param {string} companyId
 * @returns {Promise<{company:object, sources:object[], watch:object|null, openings:{count:number}}>}
 */
export async function getCompanyDetail(user, companyId) {
  const { company, watch } = await loadScopedCompany(user, companyId);
  const sources = await prisma.companySource.findMany({ where: { companyId }, include: { watches: { where: { userId: user.id } } }, orderBy: { createdAt: "asc" } });
  const visible = sources.filter((s) => (s.watches[0] && !s.watches[0].hidden) || (user.role === "ADMIN" && !watch));
  const openCount = await prisma.jobPosting.count({ where: { sourceId: { in: visible.map((s) => s.id) }, closedAt: null } });
  const latest = await latestChecks(visible.map((s) => s.id));
  const name = watch?.displayName || company.name;
  return {
    company: publicCompany(company, watch),
    sources: visible.map((s) => {
      const my = s.watches[0];
      const check = latest.get(s.id) ?? null;
      return {
        id: s.id, label: my?.label ?? s.label, url: s.url, platform: s.platform, status: my?.paused ? "PAUSED" : s.status,
        lastCheckedAt: s.lastCheckedAt, lastOkAt: s.lastOkAt, lastJobCount: s.lastJobCount,
        latestOutcome: check?.outcome ?? null, latestComplete: check ? check.complete !== false : null,
        flag: flagFor(s, { companyName: name, latest: check }), myWatch: my ? { paused: my.paused, label: my.label } : null,
      };
    }),
    watch: publicWatch(watch),
    openings: { count: openCount },
  };
}

/**
 * PATCH /api/companies/:id/watch {isTarget?, notes?}.
 * @param {string} userId
 * @param {string} companyId
 * @param {{isTarget?:boolean, notes?:string|null, displayName?:string|null}} changes validated
 * @returns {Promise<object>} the watch
 */
export async function updateCompanyWatch(userId, companyId, changes) {
  const { count } = await prisma.watchedCompany.updateMany({ where: { userId, companyId }, data: changes });
  if (count === 0) throw new FeatureError(404, "not_found", "We couldn't find that company in your list.");
  return publicWatch(await prisma.watchedCompany.findUnique({ where: { userId_companyId: { userId, companyId } } }));
}

/**
 * DELETE /api/companies/:id/watch: stop watching the company and all its sources (for the caller).
 * Matches are kept (statuses and notes survive a re-add).
 * @param {string} userId
 * @param {string} companyId
 * @returns {Promise<void>}
 */
export async function removeCompanyWatch(userId, companyId) {
  const { count } = await prisma.watchedCompany.deleteMany({ where: { userId, companyId } });
  if (count === 0) throw new FeatureError(404, "not_found", "We couldn't find that company in your list.");
  const watches = await prisma.sourceWatch.findMany({ where: { userId, source: { companyId } }, select: { sourceId: true } });
  await prisma.sourceWatch.updateMany({ where: { userId, source: { companyId } }, data: { hidden: true } });
  for (const w of watches) await syncSourceActivity(w.sourceId);
}

function postingView(p) {
  return {
    id: p.id, title: p.title, url: p.url, locationText: p.locationText, workplace: p.workplace, department: p.department,
    salaryMin: p.salaryMin, salaryMax: p.salaryMax, salaryPeriod: p.salaryPeriod, postedAt: p.postedAt, firstSeenAt: p.firstSeenAt,
    closedAt: p.closedAt, closedReason: p.closedReason, roleFamily: p.roleFamily, seniority: p.seniority,
  };
}

/**
 * GET /api/companies/:id/postings?mine=1&cursor=: current postings at the company (not only matches).
 * @param {{id:string, role:string}} user
 * @param {string} companyId
 * @param {{mine?:boolean, cursor?:string|null}} query
 * @returns {Promise<{postings:object[], nextCursor:string|null}>}
 */
export async function listCompanyPostings(user, companyId, { mine = false, cursor = null } = {}) {
  const { watch } = await loadScopedCompany(user, companyId);
  const sourceWhere = watch || user.role !== "ADMIN" ? { companyId, watches: { some: { userId: user.id, hidden: false } } } : { companyId };
  const where = {
    closedAt: null,
    source: sourceWhere,
    ...(mine ? { matches: { some: { userId: user.id, hidden: false, hiddenByUser: false } } } : {}),
  };
  const rows = await prisma.jobPosting.findMany({
    where,
    orderBy: [{ firstSeenAt: "desc" }, { id: "asc" }],
    take: PAGE_SIZE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    include: { matches: { where: { userId: user.id }, select: { id: true, score: true, status: true } } },
  });
  const page = rows.slice(0, PAGE_SIZE);
  return {
    postings: page.map((p) => {
      const m = p.matches[0];
      return { ...postingView(p), match: m ? { id: m.id, score: m.score, status: m.status } : null };
    }),
    nextCursor: rows.length > PAGE_SIZE ? page[page.length - 1].id : null,
  };
}

export { postingView };
