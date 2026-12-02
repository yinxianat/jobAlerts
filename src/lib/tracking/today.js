/**
 * Today and check-run reads (Brief v1 changes 13, 39, 42; ENG-11, ENG-17; round 2: R2-2..R2-5, R2-8).
 * Everything the UI needs to pick a state is computed here, server-side; the UI only renders.
 * - `todayRun` describes the schedule only (scheduled|running|done|missed|stalled), from the
 *   caller's point of view: it is `done` once the caller's own sources in the run are done, and
 *   its finish time is null when none of them were in it (PO ruling b).
 * - `lastChecked` is the honest "checked at": the oldest and newest latest checks over the caller's
 *   active sources (R2-4). `myActiveRun` lets the progress banner survive a reload.
 * - `allSourcesOk` is true only when every active source's latest check is OK, complete and fresh
 *   (today, or newer than today's scheduled run, or yesterday before the run time) (R2-3).
 *   Admin-paused sources are not active; they're counted in `sourceSummary.paused`.
 * - `flags` come from each source's latest check (R2-2), and `sourceSummary.attention` is the
 *   length of that same list, so "(above)" never points at nothing.
 * - New matches: strong only in `newMatches`; 40–59 in `possibleMatches` (R2-8).
 * GET only: nothing here writes.
 */
import prisma from "../db.js";
import { dailyRunLocalTime, isAtOrAfterLocalTime, localDate, localNow } from "../time.js";
import { FeatureError } from "../catalog/error-codes.js";
import { MATCH_STRONG_MIN, STALE_STATUSES } from "../catalog/index.js";
import { effectiveRunState, isRunStalled } from "../sources/runs.js";
import { flagFor, latestChecks } from "../sources/watch.js";
import { MATCH_INCLUDE, displayNames, matchView } from "./service.js";

const DAY = 86_400_000;
const NEW_LIMIT = 300;
const STALE_LIMIT = 50;
const MY_RUN_WINDOW_MS = 2 * 60 * 60 * 1000;

/** "06:00" → "6:00 AM PT" (the schedule's zone is Pacific, decision 11). */
function clockPT(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"} PT`;
}

function addOneHour(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return `${String(Math.min(23, h + 1)).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

async function checkingSourceIds(sourceIds) {
  if (sourceIds.length === 0) return new Set();
  const items = await prisma.workItem.findMany({ where: { dedupeKey: { in: sourceIds.map((id) => `check:${id}`) }, status: { in: ["QUEUED", "RUNNING"] } }, select: { dedupeKey: true } });
  return new Set(items.map((i) => i.dedupeKey.slice("check:".length)));
}

/** The caller's sources in a run: those with a SourceCheck in it, plus those whose check item adopted it. */
async function mySourcesInRun(runId, activeIds) {
  if (activeIds.length === 0) return { inRun: new Set(), done: new Set(), lastAt: null };
  const checks = await prisma.sourceCheck.findMany({ where: { runId, sourceId: { in: activeIds } }, select: { sourceId: true, createdAt: true } });
  const items = await prisma.$queryRaw`
    SELECT "payload"->>'sourceId' AS "sourceId" FROM "WorkItem"
    WHERE "type" = 'source.check' AND "payload"->'runIds' ? ${runId} AND "payload"->>'sourceId' = ANY(${activeIds}::text[])`;
  const done = new Set(checks.map((c) => c.sourceId));
  const inRun = new Set([...done, ...items.map((i) => i.sourceId)]);
  const lastAt = checks.reduce((acc, c) => (!acc || c.createdAt > acc ? c.createdAt : acc), null);
  return { inRun, done, lastAt };
}

async function todayRunFor(run, activeIds, { now, date, runTime }) {
  if (!run) {
    const missed = isAtOrAfterLocalTime(now, addOneHour(runTime));
    return { state: missed ? "missed" : "scheduled", scheduledFor: runTime, localDate: date, checkRunId: null, startedAt: null, finishedAt: null, sourcesDone: 0, sourcesTotal: 0 };
  }
  const { inRun, done, lastAt } = await mySourcesInRun(run.id, activeIds);
  const base = { scheduledFor: runTime, localDate: date, checkRunId: run.id, startedAt: run.startedAt, sourcesDone: done.size, sourcesTotal: inRun.size };
  if (inRun.size === 0) return { ...base, state: "done", finishedAt: null };
  if (done.size >= inRun.size) return { ...base, state: "done", finishedAt: run.finishedAt ?? lastAt };
  return { ...base, state: (await isRunStalled(run, { now })) ? "stalled" : "running", finishedAt: null };
}

async function myActiveRunFor(userId, now) {
  const runs = await prisma.checkRun.findMany({
    where: { trigger: "MANUAL", requestedById: userId, finishedAt: null, createdAt: { gte: new Date(now.getTime() - MY_RUN_WINDOW_MS) } },
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  for (const run of runs) {
    const state = await effectiveRunState(run);
    if (["DONE", "PARTIAL", "FAILED"].includes(state.status) && state.matching === "done") continue;
    return { checkRunId: run.id, sourcesDone: state.sourcesDone, sourcesTotal: run.sourcesTotal };
  }
  return null;
}

function groupByCompany(rows, names, viewCtx) {
  const groups = new Map();
  for (const m of rows) {
    const view = matchView(m, { displayName: names.get(m.posting.source.companyId), ...viewCtx });
    if (!groups.has(view.company.id)) groups.set(view.company.id, { company: view.company, jobs: [], newest: 0 });
    const g = groups.get(view.company.id);
    g.jobs.push(view);
    g.newest = Math.max(g.newest, new Date(m.posting.firstSeenAt).getTime());
  }
  return [...groups.values()].sort((a, b) => b.newest - a.newest).map(({ company, jobs }) => ({ company, jobs }));
}

/**
 * GET /api/today for the caller.
 * @param {{id:string, staleDays?:number}} user
 * @param {{now?:Date}} [options] test seam
 * @returns {Promise<object>} the round-2 Today shape (see the fixer report §2.5)
 */
export async function getToday(user, { now = new Date() } = {}) {
  const userId = user.id;
  const { date, time } = localNow(undefined, now);
  const runTime = dailyRunLocalTime();
  const beforeRunTime = !isAtOrAfterLocalTime(now, runTime);
  const yesterday = localDate(new Date(now.getTime() - DAY));
  const watches = await prisma.sourceWatch.findMany({ where: { userId, hidden: false }, include: { source: { include: { company: true } } } });
  const notPausedByMe = watches.filter((w) => !w.paused);
  const active = notPausedByMe.filter((w) => !w.source.adminPausedAt);
  const adminPaused = notPausedByMe.length - active.length;
  const activeIds = active.map((w) => w.sourceId);
  const [latest, checking, dismissals, watchingCount, names, run] = await Promise.all([
    latestChecks(activeIds),
    checkingSourceIds(activeIds),
    prisma.flagDismissal.findMany({ where: { userId } }),
    prisma.watchedCompany.count({ where: { userId } }),
    displayNames(userId, watches.map((w) => w.source.companyId)),
    prisma.checkRun.findUnique({ where: { scheduleKey: `daily:${date}` } }),
  ]);
  const dismissedUntil = new Map(dismissals.map((d) => [d.sourceId, d.untilRunLocalDate]));
  const todayRun = await todayRunFor(run, activeIds, { now, date, runTime });
  const beforeRun = todayRun.state === "scheduled" ? { today: date, yesterday, retryAt: clockPT(runTime) } : null;

  const isFresh = (check) => check.localDate === date
    || (run && new Date(check.createdAt) >= run.createdAt)
    || (beforeRunTime && check.localDate === yesterday);
  const isGood = (check) => Boolean(check) && check.outcome === "OK" && check.complete !== false && isFresh(check);

  let ok = 0;
  let notCheckedToday = 0;
  let allSourcesOk = active.length > 0;
  const flags = [];
  for (const w of active) {
    const check = latest.get(w.sourceId);
    const good = isGood(check);
    if (good) ok += 1;
    else allSourcesOk = false;
    const companyName = names.get(w.source.companyId) || w.source.company.name;
    const flag = flagFor(w.source, { companyName, latest: check ?? null, beforeRun });
    const until = dismissedUntil.get(w.sourceId);
    const dismissed = flag && until && (!check || check.localDate <= until);
    if (flag && !dismissed) {
      flags.push({
        sourceId: w.sourceId, companyId: w.source.companyId, companyName, label: w.label ?? w.source.label,
        code: flag.code, message: flag.message, actions: flag.actions, severity: flag.severity, vars: flag.vars,
        checkedAt: check?.createdAt ?? w.source.lastCheckedAt,
      });
    } else if (!good && !flag && !checking.has(w.sourceId)) {
      notCheckedToday += 1;
    }
  }

  const times = active.map((w) => latest.get(w.sourceId)?.createdAt).filter(Boolean).map((d) => new Date(d).getTime());
  const lastChecked = times.length ? { oldestAt: new Date(Math.min(...times)).toISOString(), newestAt: new Date(Math.max(...times)).toISOString() } : null;

  const staleDays = Number.isInteger(user.staleDays) ? user.staleDays : 14;
  const viewCtx = { staleDays, now };
  const newRows = watches.length
    ? await prisma.jobMatch.findMany({
        where: { userId, status: "NEW", hidden: false, hiddenByUser: false, posting: { closedAt: null, source: { watches: { some: { userId, hidden: false } } } } },
        include: MATCH_INCLUDE,
        orderBy: [{ score: "desc" }, { id: "asc" }],
        take: NEW_LIMIT,
      })
    : [];
  const strongRows = newRows.filter((m) => m.score >= MATCH_STRONG_MIN);
  const possibleRows = newRows.filter((m) => m.score < MATCH_STRONG_MIN);

  const staleRows = await prisma.jobMatch.findMany({
    where: { userId, status: { in: [...STALE_STATUSES] }, statusAt: { lt: new Date(now.getTime() - staleDays * DAY) } },
    include: MATCH_INCLUDE,
    orderBy: { statusAt: "asc" },
    take: STALE_LIMIT,
  });

  return {
    todayRun,
    lastChecked,
    myActiveRun: await myActiveRunFor(userId, now),
    watchingCount,
    allSourcesOk,
    sourceSummary: { total: active.length, ok, attention: flags.length, checking: checking.size, notCheckedToday, paused: adminPaused },
    flags,
    newMatches: groupByCompany(strongRows, names, viewCtx),
    possibleMatches: groupByCompany(possibleRows, names, viewCtx),
    possibleCount: possibleRows.length,
    stale: staleRows.map((m) => matchView(m, { displayName: names.get(m.posting.source.companyId), ...viewCtx })),
    localTime: time,
  };
}

/**
 * The open-role count of a run's boards (R3-3, QA-R2-1): per source, the run's own check's
 * `jobCount`, else (a skipped or failed check) the latest known `jobCount`, else
 * `CompanySource.lastJobCount`. Not `newPostings`, which counts postings new to the database
 * and is 0 when another user's check already stored them.
 * @param {string} runId
 * @param {string[]|null} onlySourceIds restrict to these (a scheduled run is scoped to the caller)
 * @returns {Promise<number>}
 */
async function rolesFoundIn(runId, onlySourceIds) {
  const checks = await prisma.sourceCheck.findMany({
    where: { runId, ...(onlySourceIds ? { sourceId: { in: onlySourceIds } } : {}) },
    select: { sourceId: true, jobCount: true, source: { select: { lastJobCount: true } } },
  });
  const missing = checks.filter((c) => c.jobCount === null).map((c) => c.sourceId);
  const known = new Map();
  if (missing.length) {
    const rows = await prisma.$queryRaw`
      SELECT DISTINCT ON ("sourceId") "sourceId", "jobCount" FROM "SourceCheck"
      WHERE "sourceId" = ANY(${missing}::text[]) AND "jobCount" IS NOT NULL
      ORDER BY "sourceId", "createdAt" DESC`;
    for (const r of rows) known.set(r.sourceId, Number(r.jobCount));
  }
  let total = 0;
  for (const c of new Map(checks.map((c) => [c.sourceId, c])).values()) {
    total += c.jobCount ?? known.get(c.sourceId) ?? c.source.lastJobCount ?? 0;
  }
  return total;
}

/**
 * GET /api/check-runs/:id: the caller's runs, or scheduled runs scoped to the caller's sources
 * (counts recomputed from SourceCheck, ENG-12). Adds `matching` and `myNewMatches` (ENG-17),
 * `myNewStrongMatches` (R2-8: band strong only), `stalled` (R2-5: 20 minutes without progress) and
 * `rolesFound` (R3-3: the boards' current open-role count, see rolesFoundIn).
 * @param {{id:string, role:string}} user
 * @param {string} runId
 * @returns {Promise<object>}
 */
export async function getCheckRun(user, runId) {
  const run = typeof runId === "string" ? await prisma.checkRun.findUnique({ where: { id: runId } }) : null;
  const isAdmin = user.role === "ADMIN";
  if (!run || (run.trigger === "MANUAL" && run.requestedById !== user.id && !isAdmin)) throw new FeatureError(404, "not_found", "We couldn't find that check.");
  const state = await effectiveRunState(run);
  let counts = { sourcesTotal: run.sourcesTotal, sourcesOk: run.sourcesOk, sourcesFailed: run.sourcesFailed, sourcesSuspicious: run.sourcesSuspicious, sourcesSkipped: run.sourcesSkipped, newPostings: run.newPostings };
  const mySources = (await prisma.sourceWatch.findMany({ where: { userId: user.id, hidden: false }, select: { sourceId: true } })).map((w) => w.sourceId);
  if (run.trigger === "SCHEDULED") {
    const checks = await prisma.sourceCheck.findMany({ where: { runId: run.id, sourceId: { in: mySources } }, select: { outcome: true, newCount: true } });
    const by = (o) => checks.filter((c) => c.outcome === o).length;
    const myActive = await prisma.sourceWatch.count({ where: { userId: user.id, hidden: false, paused: false } });
    counts = { sourcesTotal: Math.max(checks.length, run.finishedAt ? checks.length : myActive), sourcesOk: by("OK"), sourcesFailed: by("FAILED"), sourcesSuspicious: by("SUSPICIOUS"), sourcesSkipped: by("SKIPPED"), newPostings: checks.reduce((a, c) => a + c.newCount, 0) };
  }
  const rolesFound = await rolesFoundIn(run.id, run.trigger === "SCHEDULED" ? mySources : null);
  const newWhere = { userId: user.id, status: "NEW", hidden: false, hiddenByUser: false, createdAt: { gte: run.createdAt }, posting: { closedAt: null, sourceId: { in: mySources } } };
  const myNewMatches = await prisma.jobMatch.count({ where: newWhere });
  const myNewStrongMatches = await prisma.jobMatch.count({ where: { ...newWhere, score: { gte: MATCH_STRONG_MIN } } });
  return {
    id: run.id, trigger: run.trigger, localDate: run.localDate, status: state.status, matching: state.matching,
    sourcesDone: counts.sourcesOk + counts.sourcesFailed + counts.sourcesSuspicious + counts.sourcesSkipped,
    ...counts, rolesFound, myNewMatches, myNewStrongMatches, stalled: await isRunStalled(run), startedAt: run.startedAt, finishedAt: run.finishedAt,
  };
}

export { localDate };
