/**
 * Postgres work queue (plan §19, Brief v1 changes 24, 28 and 33).
 *
 * - Dedupe applies only while an item is active: the partial unique index
 *   "WorkItem_dedupe_active" (status QUEUED/RUNNING) plus INSERT … ON CONFLICT DO NOTHING.
 *   User-requested keys must include the requester (`probe:<userId>:…`); only scheduler keys
 *   are global and dated. A finished item never blocks a new one.
 * - Claim increments `attempts` and clears `progressJson` (a retry starts with fresh progress,
 *   ENG-R1-13), uses FOR UPDATE SKIP LOCKED, orders by priority and then
 *   round-robin by user (the requester with fewest running items first). A worker slot can
 *   claim scheduled work only, so the 06:00 run is never starved.
 * - Results are written only WHERE id AND lockedBy = me AND status = RUNNING, so a stale or
 *   cancelled handler can't overwrite anything.
 * - Raw SQL uses (now() AT TIME ZONE 'UTC'): Prisma stores DateTime as UTC `timestamp without time
 *   zone`, and a bare now() would be converted with the session's time zone.
 * - At most MAX_ACTIVE_USER_WORK active user-requested items per user (→ 429).
 * - After an item's DONE write commits, `complete()` runs that type's done hook (S-1, ENG-P2-3:
 *   a check run re-evaluates whether it is finished). The hooks are registered by
 *   src/lib/jobs/handlers/index.js, so the queue never imports domain code.
 */
import { randomUUID } from "node:crypto";
import prisma from "../db.js";
import { logger } from "../logger.js";
import { redact } from "../redact.js";
import { MAX_ACTIVE_USER_WORK } from "../limits.js";
import { workType } from "./catalog.js";
import { GENERIC_AI_CHECK_MS, RETRY_BACKOFF_BASE_MS, RETRY_BACKOFF_MAX_MS, STALE_LOCK_GRACE_MS, USER_WORK_TX, shortestStaleLockMs, workTimeoutMs } from "../timeouts.js";

export { WORK_TYPES } from "./catalog.js";
const ACTIVE = ["QUEUED", "RUNNING"];
/** Heartbeat version while the worker waits for migrations (health reports degraded). */
export const WAITING_VERSION = "waiting_for_migrations";

/** An expected failure thrown by a handler or by the queue itself. */
export class WorkError extends Error {
  /**
   * @param {string} code catalog error code
   * @param {string} message user-facing sentence
   * @param {{retryable?:boolean, detail?:unknown}} [options]
   */
  constructor(code, message, { retryable = false, detail } = {}) {
    super(message);
    this.name = "WorkError";
    this.code = code;
    this.retryable = retryable;
    this.detail = detail;
  }
}

/**
 * @param {number} attempt the attempt that just failed (1-based)
 * @returns {number} ms until the retry
 */
export function backoffMs(attempt) {
  return Math.min(RETRY_BACKOFF_MAX_MS, RETRY_BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1));
}

/**
 * Enqueue work. With a dedupeKey, an active item with the same key is returned instead.
 * @param {string} type
 * @param {object} payload JSON
 * @param {{priority?:number, dedupeKey?:string, requestedById?:string|null, runAfter?:Date, maxAttempts?:number, scheduled?:boolean, userInitiated?:boolean, tx?:object}} [options]
 *   `userInitiated` (default true when requestedById is set and the item is not scheduled) applies the per-user active cap;
 *   handlers enqueueing follow-up work on a user's behalf pass false.
 * @returns {Promise<{id:string, deduped:boolean}>}
 * @throws {WorkError} too_many_active_work when the requester is at the cap
 */
export async function enqueue(type, payload, options = {}) {
  const requester = options.requestedById ?? null;
  const capped = (options.userInitiated ?? (Boolean(requester) && !(options.scheduled ?? false))) && requester;
  if (!capped) return enqueueIn(options.tx ?? prisma, type, payload, options);
  // The cap check and the insert are serialised per user, so parallel requests can't overshoot (R2-22, SEC-R1-7).
  if (options.tx) {
    await lockUserWork(options.tx, requester);
    return enqueueIn(options.tx, type, payload, options);
  }
  return withUserWorkLock(requester, (tx) => enqueueIn(tx, type, payload, options));
}

async function lockUserWork(tx, userId) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`work:${userId}`}))`;
}

/**
 * Run `fn(tx)` in a transaction holding the per-user work lock, so a DB-counted cap (active
 * items, probes per hour) and the enqueue that follows it can't race (R2-22, SEC-R1-7).
 * @template T
 * @param {string} userId
 * @param {(tx:object)=>Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withUserWorkLock(userId, fn) {
  return prisma.$transaction(async (tx) => {
    await lockUserWork(tx, userId);
    return fn(tx);
  }, USER_WORK_TX);
}

async function enqueueIn(db, type, payload, options) {
  const defaults = workType(type);
  const priority = options.priority ?? defaults.priority;
  const maxAttempts = options.maxAttempts ?? defaults.maxAttempts;
  const requestedById = options.requestedById ?? null;
  const scheduled = options.scheduled ?? false;
  const runAfter = options.runAfter ?? new Date();
  const dedupeKey = options.dedupeKey ?? null;
  const userInitiated = options.userInitiated ?? (Boolean(requestedById) && !scheduled);

  if (dedupeKey) {
    const existing = await db.workItem.findFirst({ where: { dedupeKey, status: { in: ACTIVE } }, select: { id: true } });
    if (existing) return { id: existing.id, deduped: true };
  }
  if (userInitiated && requestedById) {
    const active = await db.workItem.count({ where: { requestedById, scheduled: false, status: { in: ACTIVE } } });
    if (active >= MAX_ACTIVE_USER_WORK) {
      throw new WorkError("too_many_active_work", `You have ${MAX_ACTIVE_USER_WORK} tasks running. Wait for one to finish, then try again.`, { retryable: true });
    }
  }
  if (!dedupeKey) {
    const row = await db.workItem.create({ data: { type, payload, priority, maxAttempts, requestedById, scheduled, runAfter }, select: { id: true } });
    return { id: row.id, deduped: false };
  }
  for (let tries = 0; tries < 3; tries += 1) {
    const id = randomUUID();
    const inserted = await db.$queryRaw`
      INSERT INTO "WorkItem" ("id", "type", "payload", "dedupeKey", "status", "priority", "attempts", "maxAttempts", "runAfter", "requestedById", "scheduled", "createdAt")
      VALUES (${id}, ${type}, ${JSON.stringify(payload ?? {})}::jsonb, ${dedupeKey}, 'QUEUED', ${priority}, 0, ${maxAttempts}, ${runAfter}, ${requestedById}, ${scheduled}, (now() AT TIME ZONE 'UTC'))
      ON CONFLICT ("dedupeKey") WHERE "status" IN ('QUEUED', 'RUNNING') DO NOTHING
      RETURNING "id"`;
    if (inserted.length === 1) return { id: inserted[0].id, deduped: false };
    const active = await db.workItem.findFirst({ where: { dedupeKey, status: { in: ACTIVE } }, select: { id: true } });
    if (active) return { id: active.id, deduped: true };
    // The conflicting item finished between the insert and the read: try again.
  }
  throw new Error("enqueue: dedupe conflict did not settle");
}

/**
 * Enqueue many deduped, non-user-initiated items of one type in a single statement (S-1, ENG-R1-7:
 * no per-item round trips when a run is created). Rows are inserted in ascending dedupeKey order,
 * so two concurrent callers wait on each other's unique-index entries in the same order and
 * can't deadlock. An entry whose key already has an active item is skipped, not returned.
 * @param {object} db a transaction or the client
 * @param {string} type
 * @param {{dedupeKey:string, payload:object}[]} entries
 * @param {{priority?:number, scheduled?:boolean, maxAttempts?:number}} [options]
 * @returns {Promise<{id:string, dedupeKey:string}[]>} the inserted items
 */
export async function enqueueMany(db, type, entries, options = {}) {
  if (entries.length === 0) return [];
  const defaults = workType(type);
  const priority = options.priority ?? defaults.priority;
  const maxAttempts = options.maxAttempts ?? defaults.maxAttempts;
  const scheduled = options.scheduled ?? false;
  const sorted = [...entries].sort((a, b) => (a.dedupeKey < b.dedupeKey ? -1 : a.dedupeKey > b.dedupeKey ? 1 : 0));
  const ids = sorted.map(() => randomUUID());
  const keys = sorted.map((e) => e.dedupeKey);
  const payloads = sorted.map((e) => JSON.stringify(e.payload ?? {}));
  return db.$queryRaw`
    INSERT INTO "WorkItem" ("id", "type", "payload", "dedupeKey", "status", "priority", "attempts", "maxAttempts", "runAfter", "requestedById", "scheduled", "createdAt")
    SELECT e."id", ${type}, e."payload"::jsonb, e."key", 'QUEUED', ${priority}, 0, ${maxAttempts}, (now() AT TIME ZONE 'UTC'), NULL, ${scheduled}, (now() AT TIME ZONE 'UTC')
    FROM unnest(${ids}::text[], ${keys}::text[], ${payloads}::text[]) WITH ORDINALITY AS e("id", "key", "payload", "n")
    ORDER BY e."n"
    ON CONFLICT ("dedupeKey") WHERE "status" IN ('QUEUED', 'RUNNING') DO NOTHING
    RETURNING "id", "dedupeKey"`;
}

/**
 * One item's deadline from claim: its type's timeout, except a generic-page check (`source.check`
 * with `payload.generic`, set when it is enqueued), which gets GENERIC_AI_CHECK_MS for its AI
 * extraction (sources review R8). The worker's deadline and stale-lock recovery both use this.
 * @param {{type:string, payload?:object|null}} item
 * @returns {number} ms
 */
export function itemTimeoutMs(item) {
  const base = workTimeoutMs(item.type);
  if (item.type === "source.check" && item.payload?.generic === true) return Math.max(base, GENERIC_AI_CHECK_MS);
  return base;
}

/**
 * @param {{type:string, payload?:object|null}} item
 * @returns {number} how long a RUNNING item's lock may be held before recovery takes it back
 */
export function itemStaleLockMs(item) {
  return itemTimeoutMs(item) + STALE_LOCK_GRACE_MS;
}

function normalizeRow(row) {
  return row ? { ...row, attempts: Number(row.attempts), priority: Number(row.priority), maxAttempts: Number(row.maxAttempts) } : null;
}

/**
 * Claim the next ready item for this worker.
 * @param {string} workerId
 * @param {{scheduledOnly?:boolean}} [options] true for the reserved scheduled-work slot
 * @returns {Promise<object|null>} the WorkItem now RUNNING, or null
 */
export async function claimNext(workerId, { scheduledOnly = false } = {}) {
  const rows = scheduledOnly
    ? await prisma.$queryRaw`
        UPDATE "WorkItem" SET "status" = 'RUNNING', "lockedAt" = (now() AT TIME ZONE 'UTC'), "lockedBy" = ${workerId}, "attempts" = "attempts" + 1, "progressJson" = NULL
        WHERE "id" = (
          SELECT w."id" FROM "WorkItem" w
          WHERE w."status" = 'QUEUED' AND w."runAfter" <= (now() AT TIME ZONE 'UTC') AND w."scheduled" = true
          ORDER BY w."priority", w."createdAt"
          FOR UPDATE SKIP LOCKED LIMIT 1)
        RETURNING *`
    : await prisma.$queryRaw`
        UPDATE "WorkItem" SET "status" = 'RUNNING', "lockedAt" = (now() AT TIME ZONE 'UTC'), "lockedBy" = ${workerId}, "attempts" = "attempts" + 1, "progressJson" = NULL
        WHERE "id" = (
          SELECT w."id" FROM "WorkItem" w
          WHERE w."status" = 'QUEUED' AND w."runAfter" <= (now() AT TIME ZONE 'UTC')
          ORDER BY w."priority",
            (SELECT count(*) FROM "WorkItem" r WHERE r."status" = 'RUNNING' AND w."requestedById" IS NOT NULL AND r."requestedById" = w."requestedById"),
            w."createdAt"
          FOR UPDATE SKIP LOCKED LIMIT 1)
        RETURNING *`;
  return normalizeRow(rows[0]);
}

/**
 * Store a handler's progress (shown while the client polls).
 * @param {string} id
 * @param {string} workerId
 * @param {object} progress JSON
 * @returns {Promise<boolean>} false when the item is no longer this worker's
 */
export async function setProgress(id, workerId, progress) {
  const { count } = await prisma.workItem.updateMany({ where: { id, lockedBy: workerId, status: "RUNNING" }, data: { progressJson: progress } });
  return count === 1;
}

let doneHooks = Object.freeze({});

/**
 * Register the per-type hooks `complete()` runs after an item's DONE write commits (S-1). Called
 * once by src/lib/jobs/handlers/index.js when it loads.
 * @param {Record<string, (item:{id:string, type:string})=>Promise<void>>} hooks
 * @returns {void}
 */
export function setDoneHooks(hooks) {
  doneHooks = Object.freeze({ ...hooks });
}

/** Types whose completion must re-evaluate check runs (ENG-S1-6). */
export const RUN_WORK_TYPES = Object.freeze(["source.check", "match.posting", "match.watch", "match.rescore"]);
const RUN_TYPES = new Set(RUN_WORK_TYPES);

/**
 * Throw unless a done hook is registered for every given type (ENG-S1-6). Without them, a check
 * run finishes only through the sweep, minutes later, and nothing says why. The worker calls it at
 * start-up and in `worker --selftest`.
 * @param {readonly string[]} [types] the work types that must have a hook (default: RUN_WORK_TYPES)
 * @returns {void}
 * @throws {Error} naming the types without a hook
 */
export function assertDoneHooks(types = RUN_WORK_TYPES) {
  const missing = types.filter((t) => typeof doneHooks[t] !== "function");
  if (missing.length) throw new Error(`No done hook registered for ${missing.join(", ")}: import src/lib/jobs/handlers/index.js before completing work`);
}

let warnedUnhooked = false;

/**
 * Run the done hook for an item whose DONE write has committed (S-1, ENG-P2-3: the worker's
 * `onDone(item)`). Never throws: a run that isn't finished here is finished by the sweep.
 * @param {{id:string, type:string}} item
 * @returns {Promise<void>}
 */
export async function onDone(item) {
  const hook = doneHooks[item.type];
  if (typeof hook !== "function") {
    if (RUN_TYPES.has(item.type) && !warnedUnhooked) {
      warnedUnhooked = true;
      await logger.warn("worker", "Completed run work with no done hooks registered; runs will wait for the sweep", { type: item.type });
    }
    return;
  }
  try {
    await hook(item);
  } catch (err) {
    logger.error("worker", "Done hook failed", { type: item.type, id: item.id, detail: redact(err?.message ?? String(err)) });
  }
}

/**
 * Mark DONE with a result, then run the type's done hook (`onDone`) once that write has committed.
 * @param {string} id
 * @param {object} result JSON
 * @param {{workerId?:string}} [options] when given, only this worker's RUNNING item is updated
 * @returns {Promise<boolean>} false when the item was cancelled, recovered or never ours
 */
export async function complete(id, result, { workerId } = {}) {
  const where = { id, status: "RUNNING", ...(workerId ? { lockedBy: workerId } : {}) };
  const rows = await prisma.workItem.updateManyAndReturn({ where, data: { status: "DONE", resultJson: result ?? {}, finishedAt: new Date(), lockedBy: null, errorCode: null, errorMessage: null }, select: { id: true, type: true } });
  if (rows.length !== 1) return false;
  await onDone(rows[0]);
  return true;
}

/**
 * Record a failure: retryable with attempts left → QUEUED after a backoff; otherwise FAILED.
 * @param {string} id
 * @param {{code:string, message:string, retryable?:boolean}} error
 * @param {{workerId?:string}} [options]
 * @returns {Promise<"retrying"|"failed"|"ignored">}
 */
export async function fail(id, { code, message, retryable = false }, { workerId } = {}) {
  const where = { id, status: "RUNNING", ...(workerId ? { lockedBy: workerId } : {}) };
  const item = await prisma.workItem.findFirst({ where, select: { attempts: true, maxAttempts: true } });
  if (!item) return "ignored";
  const text = String(message ?? "").slice(0, 500);
  if (retryable && item.attempts < item.maxAttempts) {
    const { count } = await prisma.workItem.updateMany({
      where, data: { status: "QUEUED", lockedBy: null, lockedAt: null, runAfter: new Date(Date.now() + backoffMs(item.attempts)), errorCode: code, errorMessage: text },
    });
    return count === 1 ? "retrying" : "ignored";
  }
  const { count } = await prisma.workItem.updateMany({ where, data: { status: "FAILED", lockedBy: null, finishedAt: new Date(), errorCode: code, errorMessage: text } });
  return count === 1 ? "failed" : "ignored";
}

/**
 * Cancel a queued or running item. A running handler sees it via `isCancelled` and its
 * result write is then ignored.
 * @param {string} id
 * @param {string|null} byUserId the requester (owner scoping); null with isAdmin for admin cancels
 * @param {{isAdmin?:boolean}} [options]
 * @returns {Promise<"cancelled"|"not_found"|"finished">}
 */
export async function cancel(id, byUserId, { isAdmin = false } = {}) {
  const scope = isAdmin ? { id } : { id, requestedById: byUserId };
  const { count } = await prisma.workItem.updateMany({ where: { ...scope, status: { in: ACTIVE } }, data: { status: "CANCELLED", finishedAt: new Date(), errorCode: "work_cancelled", errorMessage: "This task was cancelled." } });
  if (count === 1) return "cancelled";
  const exists = await prisma.workItem.findFirst({ where: scope, select: { id: true } });
  return exists ? "finished" : "not_found";
}

/**
 * @param {string} id
 * @returns {Promise<boolean>} true when the item was cancelled (or deleted)
 */
export async function isCancelled(id) {
  const row = await prisma.workItem.findUnique({ where: { id }, select: { status: true } });
  return !row || row.status === "CANCELLED";
}

/**
 * Owner-scoped read (decision 15, Brief v1 change 24): the requester, or an admin. No exceptions.
 * @param {string} id
 * @param {string} userId
 * @param {boolean} isAdmin
 * @returns {Promise<object|null>}
 */
export async function getForUser(id, userId, isAdmin) {
  if (typeof id !== "string" || id.length === 0 || id.length > 64) return null;
  return prisma.workItem.findFirst({ where: isAdmin ? { id } : { id, requestedById: userId } });
}

/**
 * Admin retry of a FAILED or CANCELLED item: back to QUEUED with fresh attempts.
 * @param {string} id
 * @returns {Promise<"queued"|"not_found"|"not_retryable"|"duplicate_active">}
 */
export async function retry(id) {
  try {
    const { count } = await prisma.workItem.updateMany({
      where: { id, status: { in: ["FAILED", "CANCELLED"] } },
      data: { status: "QUEUED", attempts: 0, runAfter: new Date(), lockedBy: null, lockedAt: null, finishedAt: null, errorCode: null, errorMessage: null },
    });
    if (count === 1) return "queued";
  } catch (err) {
    if (err?.code === "P2002" || /23505|unique/i.test(String(err?.message))) return "duplicate_active";
    throw err;
  }
  const exists = await prisma.workItem.findUnique({ where: { id }, select: { id: true } });
  return exists ? "not_retryable" : "not_found";
}

/**
 * Recover RUNNING items whose lock is older than their type's timeout + 60 s (plan §19.2).
 * The claim already counted the attempt, so an item at maxAttempts becomes FAILED, and
 * `onFailed(item, {code, message})` runs for it (the terminal-failure hook, R2-5).
 * @param {{now?:Date, onFailed?:(item:object, error:{code:string, message:string})=>Promise<void>}} [options]
 * @returns {Promise<{requeued:number, failed:number}>}
 */
export async function recoverStaleLocks({ now = new Date(), onFailed } = {}) {
  const candidates = await prisma.workItem.findMany({
    where: { status: "RUNNING", lockedAt: { lt: new Date(now.getTime() - shortestStaleLockMs()) } },
    select: { id: true, type: true, payload: true, lockedAt: true, lockedBy: true, attempts: true, maxAttempts: true },
    take: 500,
  });
  let requeued = 0;
  let failed = 0;
  for (const item of candidates) {
    if (now.getTime() - item.lockedAt.getTime() < itemStaleLockMs(item)) continue; // a generic-page check gets its longer deadline (R8)
    const where = { id: item.id, status: "RUNNING", lockedBy: item.lockedBy, lockedAt: item.lockedAt };
    if (item.attempts >= item.maxAttempts) {
      const error = { code: "work_timeout", message: "This took too long, so we stopped it. Try again." };
      const { count } = await prisma.workItem.updateMany({ where, data: { status: "FAILED", lockedBy: null, finishedAt: now, errorCode: error.code, errorMessage: error.message } });
      failed += count;
      if (count === 1 && onFailed) await onFailed(item, error);
    } else {
      const { count } = await prisma.workItem.updateMany({ where, data: { status: "QUEUED", lockedBy: null, lockedAt: null, runAfter: now } });
      requeued += count;
    }
  }
  return { requeued, failed };
}

/**
 * Put this worker's RUNNING items back in the queue (graceful shutdown). The attempt stays counted.
 * @param {string} workerId
 * @returns {Promise<number>}
 */
export async function requeueWorkerItems(workerId) {
  const { count } = await prisma.workItem.updateMany({ where: { status: "RUNNING", lockedBy: workerId }, data: { status: "QUEUED", lockedBy: null, lockedAt: null, runAfter: new Date() } });
  return count;
}
