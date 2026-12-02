/**
 * Check runs (plan §10.1–10.2, Brief v1 changes 25, 29, 30; ENG-5, ENG-17).
 *
 * A run is created with **all** of its `source.check` items in one transaction. Each item's
 * dedupeKey is `check:<sourceId>` (active-only), so two checks of one source never overlap. When
 * a source already has an active check, the new run **adopts** it: the run id is appended to the
 * item's `payload.runIds`. The check handler seals its item (`payload.sealed`) in the same
 * transaction that writes one SourceCheck per adopted run, under a row lock, so an adopter either
 * lands before the seal (and gets a SourceCheck) or sees the seal and copies the fresh result.
 *
 * A run is finished only when every source has a SourceCheck **and** its match.* items are done.
 * `finishRunIfDone` is called by the handlers; reads also derive the state (`effectiveRunState`)
 * so a run whose last finisher crashed never looks stuck. A check that dies without recording
 * (crash, timeout, stale lock) gets a FAILED SourceCheck from `recordTerminalFailure` (the queue's
 * hook) or, as a backstop, from `sweepUnfinishedRuns` (R2-5).
 */
import { randomUUID } from "node:crypto";
import prisma from "../db.js";
import { enqueue } from "../jobs/queue.js";
import { PRIORITY, WORK_TYPES } from "../catalog/index.js";
import { RUN_STALL_MS, RUN_SWEEP_AGE_MS, shortestStaleLockMs } from "../timeouts.js";
import { SOURCE_ERRORS } from "./errors.js";

/** A manual check skips a source checked OK this recently (plan §10.2). */
export const RECENT_OK_SKIP_MS = 15 * 60 * 1000;
const ACTIVE = ["QUEUED", "RUNNING"];

/** @param {string} sourceId @returns {string} the global, active-only dedupe key */
export function checkKey(sourceId) {
  return `check:${sourceId}`;
}

/**
 * Sources that are checked: at least one SourceWatch that is neither paused nor removed, and
 * no admin pause.
 * @param {{db?:object, sourceIds?:string[]}} [options] restrict to these ids
 * @returns {Promise<string[]>}
 */
export async function activeSourceIds({ db = prisma, sourceIds } = {}) {
  const rows = await db.sourceWatch.findMany({
    // An admin's global pause (CompanySource.adminPausedAt, FE-10) wins over every watcher.
    where: { paused: false, hidden: false, source: { adminPausedAt: null }, ...(sourceIds ? { sourceId: { in: sourceIds } } : {}) },
    select: { sourceId: true },
    distinct: ["sourceId"],
  });
  return rows.map((r) => r.sourceId);
}

async function adoptActiveCheck(db, sourceId, runId) {
  const rows = await db.$queryRaw`
    UPDATE "WorkItem"
    SET "payload" = jsonb_set("payload", '{runIds}', COALESCE("payload"->'runIds', '[]'::jsonb) || to_jsonb(${runId}::text))
    WHERE "dedupeKey" = ${checkKey(sourceId)} AND "status" IN ('QUEUED', 'RUNNING')
      AND COALESCE(("payload"->>'sealed')::boolean, false) = false
    RETURNING "id"`;
  return rows[0]?.id ?? null;
}

async function copyLatestCheck(db, sourceId, runId) {
  const latest = await db.sourceCheck.findFirst({ where: { sourceId, outcome: { not: "SKIPPED" } }, orderBy: { createdAt: "desc" } });
  if (!latest) return false;
  await db.sourceCheck.create({
    data: { runId, sourceId, outcome: latest.outcome, errorCode: latest.errorCode, httpStatus: latest.httpStatus, jobCount: latest.jobCount, complete: latest.complete, newCount: latest.newCount, closedCount: latest.closedCount, durationMs: latest.durationMs },
  });
  await db.checkRun.update({ where: { id: runId }, data: counterIncrement(latest.outcome, latest.newCount, latest.closedCount) });
  return true;
}

function counterIncrement(outcome, newCount = 0, closedCount = 0) {
  const field = { OK: "sourcesOk", FAILED: "sourcesFailed", SUSPICIOUS: "sourcesSuspicious", SKIPPED: "sourcesSkipped" }[outcome];
  return { [field]: { increment: 1 }, newPostings: { increment: newCount }, closedPostings: { increment: closedCount } };
}

/**
 * Give a run a check of one source: adopt the active item, or enqueue a new one. When the
 * enqueue is deduped, the conflicting item belongs to a transaction that committed while we
 * waited on the unique index (ENG-R1-1): adopt it now that it's visible. Only an item that is
 * already sealed (its SourceChecks committed) is answered by copying the latest check (R2-6).
 * @returns {Promise<"adopted"|"enqueued"|"copied">}
 */
async function attachCheck(db, { sourceId, runId, scheduled, payloadExtra }) {
  for (let tries = 0; tries < 3; tries += 1) {
    if (await adoptActiveCheck(db, sourceId, runId)) return "adopted";
    const { id, deduped } = await enqueue(WORK_TYPES.SOURCE_CHECK, { sourceId, runIds: [runId], ...payloadExtra }, {
      tx: db,
      dedupeKey: checkKey(sourceId),
      priority: scheduled ? PRIORITY.CHECK_SCHEDULED : PRIORITY.CHECK_MANUAL,
      scheduled,
      requestedById: null,
      userInitiated: false,
    });
    if (!deduped) return "enqueued";
    if (await adoptActiveCheck(db, sourceId, runId)) return "adopted";
    const item = await db.workItem.findUnique({ where: { id }, select: { status: true, payload: true } });
    if (item && ACTIVE.includes(item.status) && item.payload?.sealed === true && (await copyLatestCheck(db, sourceId, runId))) return "copied";
    // The item finished between our reads: go round and enqueue a fresh one.
  }
  throw new Error("createRunWithChecks: could not attach a check");
}

/**
 * Create a run and its check items, adopting active checks. Call inside a transaction (`db`).
 * @param {{db:object, trigger:"SCHEDULED"|"MANUAL", localDate:string, sourceIds:string[], requestedById?:string|null,
 *   companyId?:string|null, scheduleKey?:string|null, skipRecentOk?:boolean, payloadExtra?:object,
 *   matchWatch?:{userId:string, companyId:string}|null}} input
 *   `matchWatch`: a new watcher's `match.watch {runIds:[runId]}` is enqueued in this same transaction
 *   (R3-1, ENG-R2L-1), so no finisher can see the run's checks complete before its matching item
 *   exists, whether its sources were skipped, adopted or enqueued.
 * @returns {Promise<{checkRunId:string, created:boolean, enqueued:number, adopted:number, skipped:number, matchWorkItemId:string|null}>}
 */
export async function createRunWithChecks({ db, trigger, localDate, sourceIds, requestedById = null, companyId = null, scheduleKey = null, skipRecentOk = false, payloadExtra = {}, matchWatch = null }) {
  const runId = randomUUID();
  const unique = [...new Set(sourceIds)];
  if (scheduleKey) {
    const inserted = await db.$queryRaw`
      INSERT INTO "CheckRun" ("id", "trigger", "scheduleKey", "requestedById", "companyId", "localDate", "status", "matching", "sourcesTotal", "createdAt")
      VALUES (${runId}, ${trigger}::"RunTrigger", ${scheduleKey}, ${requestedById}, ${companyId}, ${localDate}, 'QUEUED', 'pending', ${unique.length}, (now() AT TIME ZONE 'UTC'))  -- columns are UTC timestamp without tz (ENG-P1)
      ON CONFLICT ("scheduleKey") DO NOTHING
      RETURNING "id"`;
    if (inserted.length === 0) {
      const existing = await db.checkRun.findUnique({ where: { scheduleKey }, select: { id: true } });
      return { checkRunId: existing.id, created: false, enqueued: 0, adopted: 0, skipped: 0, matchWorkItemId: null };
    }
  } else {
    await db.checkRun.create({ data: { id: runId, trigger, requestedById, companyId, localDate, status: "QUEUED", sourcesTotal: unique.length } });
  }
  const matchWorkItemId = matchWatch
    ? (await enqueue(WORK_TYPES.MATCH_WATCH, { userId: matchWatch.userId, companyId: matchWatch.companyId, runIds: [runId] }, { tx: db, requestedById: matchWatch.userId, priority: PRIORITY.MATCH_WATCH, userInitiated: false })).id
    : null;

  const scheduled = trigger === "SCHEDULED";
  let enqueued = 0;
  let adopted = 0;
  let skipped = 0;
  const recent = skipRecentOk
    ? new Set((await db.companySource.findMany({ where: { id: { in: unique }, lastOkAt: { gt: new Date(Date.now() - RECENT_OK_SKIP_MS) } }, select: { id: true } })).map((s) => s.id))
    : new Set();

  for (const sourceId of unique) {
    if (recent.has(sourceId)) {
      await db.sourceCheck.create({ data: { runId, sourceId, outcome: "SKIPPED", errorCode: "checked_recently" } });
      await db.checkRun.update({ where: { id: runId }, data: counterIncrement("SKIPPED") });
      skipped += 1;
      continue;
    }
    const how = await attachCheck(db, { sourceId, runId, scheduled, payloadExtra });
    if (how === "enqueued") enqueued += 1;
    else adopted += 1;
  }
  if (unique.length === 0 || skipped === unique.length) {
    // Every check is in. With a match item pending, its handler finishes the run (finishRunIfDone);
    // the sweep covers a cancelled or lost item.
    await db.checkRun.update({
      where: { id: runId },
      data: matchWorkItemId ? { status: "RUNNING", startedAt: new Date() } : { status: "DONE", matching: "done", startedAt: new Date(), finishedAt: new Date() },
    });
  }
  return { checkRunId: runId, created: true, enqueued, adopted, skipped, matchWorkItemId };
}

/**
 * Record a check's outcome for every run that adopted it, and seal the item. One transaction
 * holding the item's row lock (see the module comment).
 * @param {{workItemId:string|null, sourceId:string, runIds:string[], outcome:string, errorCode?:string|null,
 *   httpStatus?:number|null, jobCount?:number|null, complete?:boolean, newCount?:number, closedCount?:number, durationMs?:number}} input
 * @returns {Promise<string[]>} the run ids recorded
 */
export async function recordCheckForRuns({ workItemId, sourceId, runIds, outcome, errorCode = null, httpStatus = null, jobCount = null, complete = true, newCount = 0, closedCount = 0, durationMs = null }) {
  return prisma.$transaction(async (tx) => {
    let ids = [...runIds];
    if (workItemId) {
      const rows = await tx.$queryRaw`SELECT "payload" FROM "WorkItem" WHERE "id" = ${workItemId} FOR UPDATE`;
      const payloadIds = Array.isArray(rows[0]?.payload?.runIds) ? rows[0].payload.runIds : [];
      ids = [...new Set([...ids, ...payloadIds])];
      await tx.$executeRaw`UPDATE "WorkItem" SET "payload" = "payload" || '{"sealed": true}'::jsonb WHERE "id" = ${workItemId}`;
    }
    const runs = await tx.checkRun.findMany({ where: { id: { in: ids } }, select: { id: true } });
    for (const { id: runId } of runs) {
      const already = await tx.sourceCheck.findFirst({ where: { runId, sourceId }, select: { id: true } });
      if (already) continue;
      await tx.sourceCheck.create({ data: { runId, sourceId, outcome, errorCode, httpStatus, jobCount, complete, newCount, closedCount, durationMs } });
      await tx.checkRun.update({ where: { id: runId }, data: counterIncrement(outcome, newCount, closedCount) });
    }
    return runs.map((r) => r.id);
  });
}

/**
 * Mark runs RUNNING when their first check starts.
 * @param {string[]} runIds
 * @returns {Promise<void>}
 */
export async function markRunsStarted(runIds) {
  if (!runIds?.length) return;
  await prisma.checkRun.updateMany({ where: { id: { in: runIds }, status: "QUEUED" }, data: { status: "RUNNING", startedAt: new Date() } });
}

/**
 * Count a run's match items that are still pending, ignoring `excludeItemId` and items whose
 * handler already reported `progress.finished` (their DONE write may not have landed yet).
 * @param {object} db
 * @param {string} runId
 * @param {string|null} excludeItemId
 * @returns {Promise<number>}
 */
async function pendingMatchItems(db, runId, excludeItemId) {
  const rows = await db.$queryRaw`
    SELECT count(*)::int AS n FROM "WorkItem"
    WHERE "type" IN ('match.posting', 'match.watch', 'match.rescore') AND "status" IN ('QUEUED', 'RUNNING')
      AND "payload"->'runIds' ? ${runId}
      AND "id" <> ${excludeItemId ?? ""}
      AND NOT ("status" = 'RUNNING' AND COALESCE(("progressJson"->>'finished')::boolean, false))`;
  return rows[0]?.n ?? 0;
}

/**
 * Final run status from its counters.
 * @param {{sourcesOk:number, sourcesFailed:number, sourcesSuspicious:number, sourcesSkipped:number}} run
 * @returns {"DONE"|"PARTIAL"|"FAILED"}
 */
export function finalStatus(run) {
  const bad = run.sourcesFailed + run.sourcesSuspicious;
  if (bad === 0) return "DONE";
  return run.sourcesOk + run.sourcesSkipped === 0 ? "FAILED" : "PARTIAL";
}

/**
 * Finish a run when every source has a check and no match item is pending. Serialised per run
 * with an advisory lock, so two finishers never both see the other as pending.
 * @param {string} runId
 * @param {{excludeItemId?:string|null}} [options] the calling handler's own item
 * @returns {Promise<boolean>} true when the run is (now) finished
 */
export async function finishRunIfDone(runId, { excludeItemId = null } = {}) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`run:${runId}`}))`;
    const run = await tx.checkRun.findUnique({ where: { id: runId } });
    if (!run) return false;
    if (run.finishedAt) return true;
    const checks = await tx.sourceCheck.count({ where: { runId } });
    if (checks < run.sourcesTotal) return false;
    if ((await pendingMatchItems(tx, runId, excludeItemId)) > 0) {
      if (run.status === "QUEUED") await tx.checkRun.update({ where: { id: runId }, data: { status: "RUNNING" } });
      return false;
    }
    await tx.checkRun.update({ where: { id: runId }, data: { status: finalStatus(run), matching: "done", finishedAt: new Date(), startedAt: run.startedAt ?? new Date() } });
    return true;
  });
}

/**
 * The state a run is really in, derived on read (GET never writes).
 * @param {object} run CheckRun row
 * @param {{db?:object}} [options]
 * @returns {Promise<{status:string, matching:"pending"|"done", sourcesDone:number}>}
 */
export async function effectiveRunState(run, { db = prisma } = {}) {
  const sourcesDone = run.sourcesOk + run.sourcesFailed + run.sourcesSuspicious + run.sourcesSkipped;
  if (run.finishedAt) return { status: run.status, matching: "done", sourcesDone };
  if (sourcesDone < run.sourcesTotal) {
    return { status: sourcesDone > 0 || run.startedAt ? "RUNNING" : run.status, matching: "pending", sourcesDone };
  }
  const pending = await pendingMatchItems(db, run.id, null);
  return pending > 0 ? { status: "RUNNING", matching: "pending", sourcesDone } : { status: finalStatus(run), matching: "done", sourcesDone };
}

/**
 * Whether an unfinished run has stopped moving: it is older than RUN_STALL_MS and no SourceCheck
 * was written in it for RUN_STALL_MS (R2-5). Finished runs are never stalled.
 * @param {object} run CheckRun row
 * @param {{now?:Date, db?:object}} [options]
 * @returns {Promise<boolean>}
 */
export async function isRunStalled(run, { now = new Date(), db = prisma } = {}) {
  if (run.finishedAt) return false;
  const since = now.getTime() - RUN_STALL_MS;
  if (new Date(run.startedAt ?? run.createdAt).getTime() > since) return false;
  const last = await db.sourceCheck.findFirst({ where: { runId: run.id }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  return !last || last.createdAt.getTime() <= since;
}

/**
 * Repair and finish unfinished runs (R2-5, ENG-R1-2). For each run older than `repairAfterMs`
 * (the shortest stale-lock time, so no live worker can still hold its items; ENG-R2L-2): every
 * `source.check` item that references it and is terminal (FAILED, CANCELLED, or DONE without a
 * check for this run) gets a FAILED SourceCheck (`server_error`), so a check that died without its
 * handler recording never leaves a run "checking" forever, and the run is finished when complete.
 * Only a run older than `olderThanMs` that still lacks checks and has no active item referencing
 * it is force-finished with what it has. Oldest runs first (ENG-R2L-3). Called by the scheduler tick.
 * @param {{olderThanMs?:number, repairAfterMs?:number, now?:Date}} [options]
 * @returns {Promise<{repaired:number, finished:number}>}
 */
export async function sweepUnfinishedRuns({ olderThanMs = RUN_SWEEP_AGE_MS, repairAfterMs = shortestStaleLockMs(), now = new Date() } = {}) {
  const forceBefore = now.getTime() - olderThanMs;
  const runs = await prisma.checkRun.findMany({
    where: { finishedAt: null, createdAt: { lt: new Date(now.getTime() - Math.min(olderThanMs, repairAfterMs)) } },
    orderBy: { createdAt: "asc" },
    take: 500,
  });
  let repaired = 0;
  let finished = 0;
  for (const run of runs) {
    const items = await prisma.$queryRaw`
      SELECT "id", "status"::text AS status, "payload"->>'sourceId' AS "sourceId", "errorCode" FROM "WorkItem"
      WHERE "type" = 'source.check' AND "payload"->'runIds' ? ${run.id}`;
    const have = new Set((await prisma.sourceCheck.findMany({ where: { runId: run.id }, select: { sourceId: true } })).map((c) => c.sourceId));
    let active = 0;
    for (const item of items) {
      if (ACTIVE.includes(item.status)) {
        active += 1;
        continue;
      }
      if (!item.sourceId || have.has(item.sourceId)) continue;
      await recordCheckForRuns({ workItemId: null, sourceId: item.sourceId, runIds: [run.id], outcome: "FAILED", errorCode: sourceCodeFor(item.errorCode), complete: false });
      have.add(item.sourceId);
      repaired += 1;
    }
    if (await finishRunIfDone(run.id)) finished += 1;
    else if (run.createdAt.getTime() < forceBefore && active === 0 && have.size < run.sourcesTotal && (await pendingMatchItems(prisma, run.id, null)) === 0) {
      // Nothing will ever add the missing checks; stop showing this run as checking.
      const fresh = await prisma.checkRun.findUnique({ where: { id: run.id } });
      await prisma.checkRun.updateMany({ where: { id: run.id, finishedAt: null }, data: { status: finalStatus({ ...fresh, sourcesFailed: fresh.sourcesFailed + (run.sourcesTotal - have.size) }), matching: "done", finishedAt: now, startedAt: fresh.startedAt ?? now } });
      finished += 1;
    }
  }
  return { repaired, finished };
}

const TRANSIENT_FOR_WORK = { work_timeout: "timeout", worker_shutdown: "network" };

/**
 * The source error code to record for a work-level failure code: a source code stays as it is,
 * `work_timeout` becomes `timeout`, anything else `server_error`.
 * @param {string|null|undefined} code
 * @returns {string}
 */
export function sourceCodeFor(code) {
  if (code && SOURCE_ERRORS[code] && !SOURCE_ERRORS[code].probeOnly) return code;
  return TRANSIENT_FOR_WORK[code] ?? "server_error";
}

