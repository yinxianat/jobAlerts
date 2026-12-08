/**
 * Check runs (plan §10.1–10.2; phase 2 S-1: ENG-P2-2, ENG-P2-3, ENG-P2-4, ENG-R1-7).
 *
 * A run has one `CheckRunSource` row per source, bulk-inserted in the transaction that creates
 * the run. Each `source.check` item has the active-only dedupeKey `check:<sourceId>`, so two checks
 * of one source never overlap, and one check may serve several runs.
 *
 * - **Join** (`createRunWithChecks`, sources in ascending id order): the active check items are
 *   read `FOR SHARE`; a source with none gets a new item in the same transaction (a deduped insert
 *   means another transaction just committed one: read again, at most 3 times). Then, as a new
 *   statement, a joined item that is already **settled** (a SourceCheck with its `workItemId`
 *   exists) gives the run a copy of **that item's** result (row DONE); otherwise the row is PENDING
 *   with `workItemId`.
 * - **Settle** (`settleCheck`; the handler, the terminal-failure hook and the sweep alike): one
 *   transaction takes the item `FOR UPDATE`, returns if it is already settled (idempotent), marks
 *   every PENDING row with that `workItemId` DONE and writes one SourceCheck per run. The
 *   FOR SHARE / FOR UPDATE pair makes join and settle serial per item: a joiner either commits
 *   before the settle's UPDATE starts, or it sees the settlement.
 * - **Matching** (`MatchLink`): `match.posting` items enqueued in a check's diff transaction are
 *   linked by `checkItemId`; a new watcher's `match.watch` by `runId`, in the run's transaction
 *   (R3-1). A run's matching is pending while a linked item is QUEUED or RUNNING, read from
 *   `WorkItem.status`, so retries, crashes and cancels need no bookkeeping, and a late joiner
 *   inherits the item's match work.
 * - **Finished** (`finishRunIfDone`, under a per-run advisory lock): rows = `sourcesTotal`, none
 *   PENDING, and no pending linked match item. Called after a settle commits, after a linked
 *   item's DONE write commits (the queue's `onDone` hook) or it fails for good, after a run's
 *   creation commits, and by the sweep. Reads also derive the state (`effectiveRunState`).
 * - **Sweep** (`sweepUnfinishedRuns`): settles PENDING rows whose item is terminal without a
 *   settlement, re-evaluates unfinished runs, and force-finishes a run past RUN_SWEEP_AGE_MS that
 *   nothing will ever finish.
 * - **Deadlocks** (ENG-S1-3): the FOR SHARE join, the FOR UPDATE settle and concurrent creations'
 *   unique-index waits can rarely form a cycle (40P01) or wait past a lock timeout (55P03).
 *   `createRunWithChecks` runs under a savepoint and retries once from it; a settle that fails is
 *   retried by its work item.
 * - **Legacy shim** (ENG-S1-1, ENG-S1-4; ONE RELEASE): runs and items written the phase-1a way
 *   (`payload.runIds`, `payload.sealed`) by the old web process during the S-1 deploy are adopted
 *   at settle time and by the sweep. Remove it in the phase-2 cleanup migration task.
 */
import { randomUUID } from "node:crypto";
import prisma from "../db.js";
import { logger } from "../logger.js";
import { enqueue, enqueueMany } from "../jobs/queue.js";
import { PRIORITY, WORK_TYPES } from "../catalog/index.js";
import { RUN_STALL_MS, RUN_SWEEP_AGE_MS, RUN_TX, shortestStaleLockMs } from "../timeouts.js";
import { SOURCE_ERRORS } from "./errors.js";

/** A manual check skips a source checked OK this recently (plan §10.2). */
export const RECENT_OK_SKIP_MS = 15 * 60 * 1000;
const ACTIVE = ["QUEUED", "RUNNING"];
const JOIN_TRIES = 3;
const COUNTER = { OK: "sourcesOk", FAILED: "sourcesFailed", SUSPICIOUS: "sourcesSuspicious", SKIPPED: "sourcesSkipped" };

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

/** Counter increments for a list of results ({outcome, newCount, closedCount}). */
function counterIncrements(results) {
  const data = {};
  let newPostings = 0;
  let closedPostings = 0;
  for (const r of results) {
    const field = COUNTER[r.outcome];
    data[field] = { increment: (data[field]?.increment ?? 0) + 1 };
    newPostings += r.newCount ?? 0;
    closedPostings += r.closedCount ?? 0;
  }
  if (newPostings) data.newPostings = { increment: newPostings };
  if (closedPostings) data.closedPostings = { increment: closedPostings };
  return data;
}

/** The fields of a SourceCheck that make up a check's result (what a late joiner copies). */
function resultOf(check) {
  return {
    outcome: check.outcome, errorCode: check.errorCode, httpStatus: check.httpStatus, jobCount: check.jobCount,
    complete: check.complete, newCount: check.newCount, closedCount: check.closedCount, durationMs: check.durationMs,
  };
}

/**
 * Join steps (1) and (2) for every source to check: find the active items FOR SHARE, enqueue the
 * missing ones, and repeat for keys whose insert was deduped (ENG-P2-2).
 * @returns {Promise<{items:Map<string,string>, fresh:Set<string>}>} sourceId → workItemId, and the
 *   item ids enqueued here
 */
async function attachChecks(db, { sourceIds, scheduled, payloadExtra }) {
  const items = new Map();
  const fresh = new Set();
  let remaining = sourceIds;
  for (let tries = 0; tries < JOIN_TRIES && remaining.length > 0; tries += 1) {
    const keys = remaining.map(checkKey);
    const active = await db.$queryRaw`
      SELECT "id", "dedupeKey" FROM "WorkItem"
      WHERE "dedupeKey" = ANY(${keys}::text[]) AND "status" IN ('QUEUED', 'RUNNING')
      ORDER BY "dedupeKey"
      FOR SHARE`;
    for (const row of active) items.set(row.dedupeKey.slice("check:".length), row.id);
    const missing = remaining.filter((id) => !items.has(id));
    // A generic page's check carries `generic: true`: the queue gives it the longer AI deadline (R8).
    const generic = missing.length
      ? new Set((await db.companySource.findMany({ where: { id: { in: missing }, platform: "GENERIC_HTML" }, select: { id: true } })).map((s) => s.id))
      : new Set();
    const inserted = await enqueueMany(db, WORK_TYPES.SOURCE_CHECK, missing.map((sourceId) => ({ dedupeKey: checkKey(sourceId), payload: { sourceId, ...payloadExtra, ...(generic.has(sourceId) ? { generic: true } : {}) } })), {
      priority: scheduled ? PRIORITY.CHECK_SCHEDULED : PRIORITY.CHECK_MANUAL,
      scheduled,
    });
    for (const row of inserted) {
      items.set(row.dedupeKey.slice("check:".length), row.id);
      fresh.add(row.id);
    }
    // A deduped insert: another transaction committed an active item for that key meanwhile.
    remaining = missing.filter((id) => !items.has(id));
  }
  if (remaining.length > 0) throw new Error("createRunWithChecks: could not attach a check");
  return { items, fresh };
}

/** Postgres codes after which a run-creating transaction is retried once (ENG-S1-3). */
const RETRYABLE_TX_CODES = new Set(["40P01", "55P03"]); // deadlock_detected, lock_not_available

/**
 * Whether an error is a deadlock (40P01) or a lock timeout (55P03), however Prisma or the pg
 * adapter wrapped it.
 * @param {unknown} err
 * @returns {boolean}
 */
export function isRetryableTxError(err) {
  for (let e = err, depth = 0; e && typeof e === "object" && depth < 6; e = e.cause, depth += 1) {
    const codes = [e.code, e.originalCode, e.meta?.code, e.meta?.driverAdapterError?.cause?.originalCode, e.meta?.driverAdapterError?.cause?.code];
    if (codes.some((c) => RETRYABLE_TX_CODES.has(c))) return true;
    if (/deadlock detected|lock timeout|could not obtain lock|\b(40P01|55P03)\b/i.test(String(e.message ?? ""))) return true;
  }
  return false;
}

/**
 * Create a run, its CheckRunSource rows and its check items, joining active checks (ENG-P2-2).
 * Call inside a transaction (`db`); after it commits, call `finishRunIfDone(checkRunId)` (a match
 * item of a joined check may have finished while this transaction was open).
 * @param {{db:object, trigger:"SCHEDULED"|"MANUAL", localDate:string, sourceIds:string[], requestedById?:string|null,
 *   companyId?:string|null, scheduleKey?:string|null, skipRecentOk?:boolean, payloadExtra?:object,
 *   matchWatch?:{userId:string, companyId:string}|null}} input
 *   `matchWatch`: a new watcher's `match.watch` is enqueued and linked to the run (`MatchLink.runId`)
 *   in this same transaction (R3-1, ENG-R2L-1), so no finisher can see the run's checks complete
 *   before its matching item exists, whether its sources were skipped, joined or enqueued.
 * @returns {Promise<{checkRunId:string, created:boolean, enqueued:number, adopted:number, skipped:number, matchWorkItemId:string|null}>}
 *   `adopted` counts sources that joined an active check (copied or pending)
 */
export async function createRunWithChecks(input) {
  // ENG-S1-3: the join's FOR SHARE, a settle's FOR UPDATE and concurrent creations' unique-index
  // waits can rarely form a cycle (40P01) or wait past a lock timeout (55P03). The work runs under
  // a savepoint, so Postgres aborting it rolls back only this run's statements; it is retried once.
  const { db } = input;
  await db.$executeRaw`SAVEPOINT run_create`;
  let r;
  try {
    r = await createRunOnce(input);
  } catch (err) {
    if (!isRetryableTxError(err)) throw err;
    await db.$executeRaw`ROLLBACK TO SAVEPOINT run_create`;
    await logger.warn("runs", "Run creation hit a deadlock or lock timeout; retrying once", { detail: String(err?.message ?? err).slice(0, 200) });
    r = await createRunOnce(input);
  }
  await db.$executeRaw`RELEASE SAVEPOINT run_create`;
  return r;
}

async function createRunOnce({ db, trigger, localDate, sourceIds, requestedById = null, companyId = null, scheduleKey = null, skipRecentOk = false, payloadExtra = {}, matchWatch = null }) {
  const runId = randomUUID();
  const unique = [...new Set(sourceIds)].sort();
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
  let matchWorkItemId = null;
  if (matchWatch) {
    matchWorkItemId = (await enqueue(WORK_TYPES.MATCH_WATCH, { userId: matchWatch.userId, companyId: matchWatch.companyId }, { tx: db, requestedById: matchWatch.userId, priority: PRIORITY.MATCH_WATCH, userInitiated: false })).id;
    await db.matchLink.create({ data: { matchItemId: matchWorkItemId, runId } });
  }

  const recent = skipRecentOk
    ? new Set((await db.companySource.findMany({ where: { id: { in: unique }, lastOkAt: { gt: new Date(Date.now() - RECENT_OK_SKIP_MS) } }, select: { id: true } })).map((s) => s.id))
    : new Set();
  const skippedIds = unique.filter((id) => recent.has(id));
  const toCheck = unique.filter((id) => !recent.has(id));
  const now = new Date();
  const rows = [];
  const results = [];

  if (skippedIds.length) {
    const checks = await db.sourceCheck.createManyAndReturn({ data: skippedIds.map((sourceId) => ({ runId, sourceId, outcome: "SKIPPED", errorCode: "checked_recently" })), select: { id: true, sourceId: true } });
    for (const c of checks) {
      rows.push({ runId, sourceId: c.sourceId, state: "DONE", sourceCheckId: c.id, settledAt: now });
      results.push({ outcome: "SKIPPED" });
    }
  }

  const { items, fresh } = await attachChecks(db, { sourceIds: toCheck, scheduled: trigger === "SCHEDULED", payloadExtra });
  // Join step (3), as a new statement: a joined item that is already settled gives this run a copy of its own result.
  const joinedIds = [...items.values()].filter((id) => !fresh.has(id));
  const settled = await settledChecks(db, joinedIds);
  const copies = new Set(toCheck.filter((sourceId) => settled.has(items.get(sourceId))));
  if (copies.size) {
    const made = await db.sourceCheck.createManyAndReturn({
      data: [...copies].map((sourceId) => ({ runId, sourceId, workItemId: items.get(sourceId), ...resultOf(settled.get(items.get(sourceId))) })),
      select: { id: true, sourceId: true },
    });
    for (const c of made) {
      const workItemId = items.get(c.sourceId);
      rows.push({ runId, sourceId: c.sourceId, state: "DONE", workItemId, sourceCheckId: c.id, settledAt: now });
      results.push(resultOf(settled.get(workItemId)));
    }
  }
  for (const sourceId of toCheck) {
    if (!copies.has(sourceId)) rows.push({ runId, sourceId, state: "PENDING", workItemId: items.get(sourceId) });
  }
  if (rows.length) await db.checkRunSource.createMany({ data: rows });
  if (results.length) await db.checkRun.update({ where: { id: runId }, data: counterIncrements(results) });

  if (rows.every((r) => r.state === "DONE")) {
    // Every check is in. With a match item pending, the item's done hook (or the sweep) finishes the run.
    if ((await pendingMatchItems(db, runId)) > 0) {
      await db.checkRun.update({ where: { id: runId }, data: { status: "RUNNING", startedAt: now } });
    } else {
      const run = await db.checkRun.findUnique({ where: { id: runId } });
      await db.checkRun.update({ where: { id: runId }, data: { status: finalStatus(run), matching: "done", startedAt: now, finishedAt: now } });
    }
  }
  return { checkRunId: runId, created: true, enqueued: fresh.size, adopted: items.size - fresh.size, skipped: skippedIds.length, matchWorkItemId };
}

/**
 * The result each settled check item was settled with: its oldest SourceCheck with that
 * `workItemId` (ENG-P2-2). LEGACY (ENG-S1-4): an item sealed by the phase-1a worker
 * (`payload.sealed`) is settled too, with the SourceCheck it wrote for a run in its `payload.runIds`.
 * @param {object} db
 * @param {string[]} itemIds
 * @returns {Promise<Map<string, object>>} itemId → SourceCheck row
 */
async function settledChecks(db, itemIds) {
  if (itemIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT DISTINCT ON ("itemId") * FROM (
      SELECT c."workItemId" AS "itemId", 0 AS "legacyRank", c.* FROM "SourceCheck" c
      WHERE c."workItemId" = ANY(${itemIds}::text[])
      UNION ALL
      -- LEGACY shim (ENG-S1-4), remove in the phase-2 cleanup migration task.
      SELECT w."id" AS "itemId", 1 AS "legacyRank", c.* FROM "WorkItem" w
      JOIN "SourceCheck" c ON c."sourceId" = w."payload"->>'sourceId' AND c."workItemId" IS NULL
        AND c."runId" IN (SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(w."payload"->'runIds') = 'array' THEN w."payload"->'runIds' ELSE '[]'::jsonb END))
      WHERE w."id" = ANY(${itemIds}::text[]) AND w."payload"->>'sealed' = 'true'
    ) s
    ORDER BY "itemId", "legacyRank", "createdAt"`;
  return new Map(rows.map((c) => [c.itemId, c]));
}

/**
 * Whether a check item is settled: a SourceCheck with its `workItemId` exists (ENG-P2-2), or it is
 * a legacy sealed item (ENG-S1-4, see `settledChecks`).
 * @param {string} workItemId
 * @param {{db?:object}} [options]
 * @returns {Promise<boolean>}
 */
export async function isCheckSettled(workItemId, { db = prisma } = {}) {
  return (await settledChecks(db, [workItemId])).has(workItemId);
}

// ─── LEGACY SHIM (ENG-S1-1, ENG-S1-4): ONE RELEASE ONLY ─────────────────────────────────────────
// During the S-1 deploy the old web instance can still create runs the phase-1a way: no
// CheckRunSource rows, the run ids in the check items' `payload.runIds` (and in its `match.watch`
// item's), skipped and copied sources as bare SourceChecks. These helpers give such a run the rows
// and MatchLinks the migration's backfill would have given it, so the new worker finishes it
// normally. REMOVE them (and every "LEGACY" branch in this file) in the phase-2 cleanup migration
// task, together with `checkSource`'s `runIds` option.

/**
 * LEGACY: the unfinished runs a check item lists in `payload.runIds`.
 * @param {object} db
 * @param {string} workItemId
 * @returns {Promise<string[]>}
 */
async function legacyRunsOfItem(db, workItemId) {
  const rows = await db.$queryRaw`
    SELECT DISTINCT r."id" FROM "WorkItem" w CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(w."payload"->'runIds') = 'array' THEN w."payload"->'runIds' ELSE '[]'::jsonb END) AS x("runId")
    JOIN "CheckRun" r ON r."id" = x."runId" AND r."finishedAt" IS NULL
    WHERE w."id" = ${workItemId}`;
  return rows.map((r) => r.id);
}

/**
 * LEGACY: give old-format runs their rows and MatchLinks (the migration's backfill, steps 1–3):
 * DONE rows from the SourceChecks they already have, PENDING rows from the `source.check` items
 * that list them (only `checkItemId` when given, any status otherwise), and a MatchLink for each
 * active `match.*` item that lists one of them. Idempotent (`ON CONFLICT DO NOTHING`).
 * @param {object} db
 * @param {string[]} runIds unfinished runs
 * @param {{checkItemId?:string}} [options]
 * @returns {Promise<void>}
 */
async function adoptLegacyRuns(db, runIds, { checkItemId } = {}) {
  if (runIds.length === 0) return;
  await db.$executeRaw`
    INSERT INTO "CheckRunSource" ("runId", "sourceId", "state", "sourceCheckId", "settledAt", "createdAt")
    SELECT DISTINCT ON (c."runId", c."sourceId") c."runId", c."sourceId", 'DONE'::"RunSourceState", c."id", c."createdAt", (now() AT TIME ZONE 'UTC')
    FROM "SourceCheck" c WHERE c."runId" = ANY(${runIds}::text[])
    ORDER BY c."runId", c."sourceId", c."createdAt" DESC
    ON CONFLICT DO NOTHING`;
  await db.$executeRaw`
    INSERT INTO "CheckRunSource" ("runId", "sourceId", "state", "workItemId", "createdAt")
    SELECT DISTINCT ON (x."runId", s."id") x."runId", s."id", 'PENDING'::"RunSourceState", w."id", (now() AT TIME ZONE 'UTC')
    FROM "WorkItem" w CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(w."payload"->'runIds') = 'array' THEN w."payload"->'runIds' ELSE '[]'::jsonb END) AS x("runId")
    JOIN "CompanySource" s ON s."id" = w."payload"->>'sourceId'
    WHERE w."type" = 'source.check' AND x."runId" = ANY(${runIds}::text[])
      AND (${checkItemId ?? null}::text IS NULL OR w."id" = ${checkItemId ?? null}::text)
    ORDER BY x."runId", s."id", w."createdAt" DESC
    ON CONFLICT DO NOTHING`;
  await db.$executeRaw`
    INSERT INTO "MatchLink" ("matchItemId", "runId")
    SELECT DISTINCT ON (w."id") w."id", x."runId"
    FROM "WorkItem" w CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(w."payload"->'runIds') = 'array' THEN w."payload"->'runIds' ELSE '[]'::jsonb END) WITH ORDINALITY AS x("runId", n)
    WHERE w."type" IN ('match.posting', 'match.watch', 'match.rescore') AND w."status" IN ('QUEUED', 'RUNNING')
      AND w."payload"->'runIds' ?| ${runIds}::text[] AND x."runId" = ANY(${runIds}::text[])
    ORDER BY w."id", x.n
    ON CONFLICT DO NOTHING`;
}
// ─── end of LEGACY SHIM helpers ───────────────────────────────────────────────────────────────

/**
 * Settle a check (ENG-P2-2): in one transaction holding the item's row lock, mark every PENDING
 * row that points at it DONE and write one SourceCheck per run, with the runs' counters. Idempotent:
 * an item that is already settled keeps its result (a PENDING row that still points at it, which
 * only the legacy shim or hand-built state can make, gets a copy of that result). Then each
 * settled run is finished if it can be.
 * Used by the `source.check` handler, its terminal-failure hook and the sweep.
 * @param {{workItemId:string, sourceId?:string, outcome:"OK"|"SUSPICIOUS"|"FAILED", errorCode?:string|null,
 *   httpStatus?:number|null, jobCount?:number|null, complete?:boolean, newCount?:number, closedCount?:number, durationMs?:number|null}} input
 * @returns {Promise<string[]>} the run ids settled now (empty when it was already settled)
 */
export async function settleCheck({ workItemId, outcome, errorCode = null, httpStatus = null, jobCount = null, complete = true, newCount = 0, closedCount = 0, durationMs = null }) {
  return settleWith(workItemId, { outcome, errorCode, httpStatus, jobCount, complete, newCount, closedCount, durationMs });
}

/**
 * For an item that is already settled: give any PENDING row that still points at it a copy of its
 * result (legacy sealed items joined by the new web, ENG-S1-4). A no-op otherwise.
 * @param {string} workItemId
 * @returns {Promise<string[]>} the run ids settled now
 */
export async function settleFromPrior(workItemId) {
  return settleWith(workItemId, null);
}

/** `result` null: settle only with the item's prior result, if it has one. */
async function settleWith(workItemId, result) {
  const runIds = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "WorkItem" WHERE "id" = ${workItemId} FOR UPDATE`;
    await adoptLegacyRuns(tx, await legacyRunsOfItem(tx, workItemId), { checkItemId: workItemId }); // LEGACY (ENG-S1-1)
    const prior = (await settledChecks(tx, [workItemId])).get(workItemId);
    const use = prior ? resultOf(prior) : result;
    if (!use) return [];
    const rows = await tx.$queryRaw`
      UPDATE "CheckRunSource" SET "state" = 'DONE', "settledAt" = (now() AT TIME ZONE 'UTC')
      WHERE "workItemId" = ${workItemId} AND "state" = 'PENDING'
      RETURNING "runId", "sourceId"`;
    if (rows.length === 0) return [];
    const checks = await tx.sourceCheck.createManyAndReturn({ data: rows.map((r) => ({ runId: r.runId, sourceId: r.sourceId, workItemId, ...use })), select: { id: true, runId: true, sourceId: true } });
    await linkSourceChecks(tx, checks);
    const ids = rows.map((r) => r.runId);
    await tx.checkRun.updateMany({ where: { id: { in: ids } }, data: counterIncrements([use]) });
    return ids;
  }, RUN_TX);
  for (const runId of runIds) await finishRunIfDone(runId);
  return runIds;
}

async function linkSourceChecks(tx, checks) {
  if (checks.length === 0) return;
  await tx.$executeRaw`
    UPDATE "CheckRunSource" c SET "sourceCheckId" = v."checkId"
    FROM unnest(${checks.map((c) => c.runId)}::text[], ${checks.map((c) => c.sourceId)}::text[], ${checks.map((c) => c.id)}::text[]) AS v("runId", "sourceId", "checkId")
    WHERE c."runId" = v."runId" AND c."sourceId" = v."sourceId"`;
}

/**
 * Link `match.posting` items to the check whose diff enqueued them (ENG-P2-3). Call in the diff
 * transaction, with the items.
 * @param {object} tx
 * @param {{checkItemId:string, matchItemIds:string[]}} input
 * @returns {Promise<void>}
 */
export async function linkMatchItemsToCheck(tx, { checkItemId, matchItemIds }) {
  if (matchItemIds.length === 0) return;
  await tx.matchLink.createMany({ data: matchItemIds.map((matchItemId) => ({ matchItemId, checkItemId })), skipDuplicates: true });
}

/**
 * Mark the runs a check serves RUNNING when it starts.
 * @param {{workItemId:string}} input
 * @returns {Promise<void>}
 */
export async function markRunsStarted({ workItemId }) {
  await prisma.$executeRaw`
    UPDATE "CheckRun" SET "status" = 'RUNNING', "startedAt" = (now() AT TIME ZONE 'UTC')
    WHERE "status" = 'QUEUED' AND ("id" IN (SELECT "runId" FROM "CheckRunSource" WHERE "workItemId" = ${workItemId})
      OR "id" IN (SELECT x FROM "WorkItem" w CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(w."payload"->'runIds') = 'array' THEN w."payload"->'runIds' ELSE '[]'::jsonb END) AS x WHERE w."id" = ${workItemId}))  -- LEGACY (ENG-S1-1)`;
}

/**
 * Count a run's pending match items (ENG-P2-3): QUEUED or RUNNING items linked by `runId`, or by
 * `checkItemId` to a check one of the run's rows points at.
 * @param {object} db
 * @param {string} runId
 * @returns {Promise<number>}
 */
async function pendingMatchItems(db, runId) {
  const rows = await db.$queryRaw`
    SELECT count(*)::int AS n FROM "MatchLink" l JOIN "WorkItem" w ON w."id" = l."matchItemId"
    WHERE w."status" IN ('QUEUED', 'RUNNING')
      AND (l."runId" = ${runId}
        OR l."checkItemId" IN (SELECT "workItemId" FROM "CheckRunSource" WHERE "runId" = ${runId} AND "workItemId" IS NOT NULL))`;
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
 * Finish a run when it has a row for every source, none PENDING, and no pending linked match item
 * (ENG-P2-3). Counted in SQL; nothing parses JSON. Serialised per run with an advisory lock, so
 * two finishers never both see the other as pending.
 * @param {string} runId
 * @returns {Promise<boolean>} true when the run is (now) finished
 */
export async function finishRunIfDone(runId) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`run:${runId}`}))`;
    const run = await tx.checkRun.findUnique({ where: { id: runId } });
    if (!run) return false;
    if (run.finishedAt) return true;
    const [rows] = await tx.$queryRaw`
      SELECT count(*)::int AS total, (count(*) FILTER (WHERE "state" = 'PENDING'))::int AS pending
      FROM "CheckRunSource" WHERE "runId" = ${runId}`;
    if (rows.total < run.sourcesTotal || rows.pending > 0) return false;
    if ((await pendingMatchItems(tx, runId)) > 0) {
      if (run.status === "QUEUED") await tx.checkRun.update({ where: { id: runId }, data: { status: "RUNNING" } });
      return false;
    }
    await tx.checkRun.update({ where: { id: runId }, data: { status: finalStatus(run), matching: "done", finishedAt: new Date(), startedAt: run.startedAt ?? new Date() } });
    return true;
  });
}

/**
 * Re-evaluate every unfinished run a work item belongs to: through its CheckRunSource rows (a
 * `source.check`), its MatchLink's run, or its MatchLink's check. The queue's done hook and the
 * match items' terminal-failure hook (S-1, ENG-P2-3).
 * @param {{id:string}} item
 * @returns {Promise<void>}
 */
export async function finishRunsForItem(item) {
  const runs = await prisma.$queryRaw`
    SELECT DISTINCT r."id" FROM "CheckRun" r
    WHERE r."finishedAt" IS NULL AND r."id" IN (
      SELECT "runId" FROM "CheckRunSource" WHERE "workItemId" = ${item.id}
      UNION SELECT "runId" FROM "MatchLink" WHERE "matchItemId" = ${item.id} AND "runId" IS NOT NULL
      UNION SELECT c."runId" FROM "MatchLink" l JOIN "CheckRunSource" c ON c."workItemId" = l."checkItemId" WHERE l."matchItemId" = ${item.id})`;
  for (const { id } of runs) await finishRunIfDone(id);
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
  const pending = await pendingMatchItems(db, run.id);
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
 * Settle the PENDING rows of a check item that is terminal (or gone). If the item is settled, a
 * row that still points at it joined after its settlement (only the legacy shim or hand-built state
 * can do that): it gets a copy of the item's result. Otherwise the item is settled FAILED for every
 * run it serves.
 * @returns {Promise<number>} runs settled
 */
async function repairRow({ workItemId, errorCode }) {
  const failed = { outcome: "FAILED", errorCode: sourceCodeFor(errorCode), httpStatus: null, jobCount: null, complete: false, newCount: 0, closedCount: 0, durationMs: null };
  return (await settleWith(workItemId, failed)).length;
}

/**
 * Repair and finish unfinished runs (R2-5, ENG-R1-2; S-1 ENG-P2-3). For each run older than
 * `repairAfterMs` (the shortest stale-lock time, so no live worker can still hold its items;
 * ENG-R2L-2), oldest first (ENG-R2L-3):
 * 1. every PENDING row whose check item is terminal (FAILED, CANCELLED, DONE) or gone and has no
 *    settlement is settled FAILED (`sourceCodeFor` the item's error code);
 * 2. the run is finished if it can be;
 * 3. a run older than `olderThanMs` that is still unfinished, with no active check item and no
 *    pending match item, is force-finished with what it has (missing sources count as failed).
 * Called by the scheduler tick and the nightly purge.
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
    // LEGACY (ENG-S1-1): an old-format run (fewer rows than sources) gets its rows and links first.
    if ((await prisma.checkRunSource.count({ where: { runId: run.id } })) < run.sourcesTotal) await adoptLegacyRuns(prisma, [run.id]);
    const rows = await prisma.$queryRaw`
      SELECT c."sourceId", c."workItemId", w."status"::text AS status, w."errorCode"
      FROM "CheckRunSource" c LEFT JOIN "WorkItem" w ON w."id" = c."workItemId"
      WHERE c."runId" = ${run.id} AND c."state" = 'PENDING' AND c."workItemId" IS NOT NULL`;
    let active = 0;
    for (const row of rows) {
      if (ACTIVE.includes(row.status)) active += 1;
      else repaired += await repairRow(row);
    }
    if (await finishRunIfDone(run.id)) finished += 1;
    else if (run.createdAt.getTime() < forceBefore && active === 0 && (await pendingMatchItems(prisma, run.id)) === 0) {
      // Nothing will ever settle the missing sources; stop showing this run as checking.
      const have = (await prisma.sourceCheck.findMany({ where: { runId: run.id }, select: { sourceId: true }, distinct: ["sourceId"] })).length;
      const fresh = await prisma.checkRun.findUnique({ where: { id: run.id } });
      const missing = Math.max(0, run.sourcesTotal - have);
      const { count } = await prisma.checkRun.updateMany({ where: { id: run.id, finishedAt: null }, data: { status: finalStatus({ ...fresh, sourcesFailed: fresh.sourcesFailed + missing }), matching: "done", finishedAt: now, startedAt: fresh.startedAt ?? now } });
      finished += count;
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
