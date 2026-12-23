/**
 * In-process runner for Skill Mall AI jobs (owner report 2026-12-22: the Railway worker service kept failing to
 * start, blocking every Daily talk, Job prep and Sample story until the user fixed the worker). The web process
 * now picks up `mall.avatars`, `mall.prep` and `mall.talk` work items on its own, so these features keep working
 * whenever the web service is up. When the standalone worker (scripts/worker.mjs) is also running, both compete
 * safely through the queue's FOR UPDATE SKIP LOCKED claim: at most one picks each item.
 *
 * The standalone worker still owns everything else: the 06:00 run, maintenance, source checks, match scoring,
 * company research. The inline runner only claims Skill Mall types, so a flaky web process can't swallow the
 * daily run.
 *
 * One runner per web process, through a globalThis singleton that survives Next.js hot reload. Vitest-gated so
 * unit tests don't start a background loop in a shared DB (tests drive `runOneInline` directly instead). On
 * SIGTERM / SIGINT the runner stops claiming, lets in-flight items notice shutdown through WorkError's
 * work_cancelled signal, and hands anything still RUNNING back to the queue (`requeueWorkerItems`). Every minute
 * it also calls `recoverStaleLocks` so a web crash doesn't leave items locked forever when the standalone worker
 * isn't around to sweep.
 *
 * Heartbeats use the `web-inline:` prefix so the admin diagnostic (`getWorkerStatus`) can ignore them and still
 * report the standalone worker's real state (that worker is needed for the daily run).
 */
import { randomBytes } from "node:crypto";
import prisma from "../db.js";
import { logger } from "../logger.js";
import { recoverStaleLocks, requeueWorkerItems } from "./queue.js";

/** Work types this runner claims; every other type stays with the standalone worker. */
export const INLINE_RUNNER_TYPES = Object.freeze(["mall.avatars", "mall.prep", "mall.talk"]);
/** Prefix on the inline runner's workerId so `getWorkerStatus` can tell it apart from the standalone worker. */
export const INLINE_WORKER_PREFIX = "web-inline:";
/** How many Skill Mall jobs the web process runs at once. */
export const INLINE_RUNNER_CONCURRENCY = 2;

const POLL_MS = 2 * 1000;
const HEARTBEAT_MS = 30 * 1000;
const STALE_SWEEP_MS = 60 * 1000;
const SHUTDOWN_WAIT_MS = 5 * 1000;
const STATE = Symbol.for("careerplans.inlineRunner.v1");

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

/**
 * Claim one QUEUED Skill Mall work item for this runner, or null when none is ready. Uses
 * FOR UPDATE SKIP LOCKED so a standalone worker running at the same time can't race on the same row.
 * @param {string} workerId
 * @returns {Promise<object|null>}
 */
export async function claimInline(workerId) {
  const placeholders = INLINE_RUNNER_TYPES.map((_, i) => `$${i + 2}`).join(", ");
  const sql = `
    UPDATE "WorkItem"
       SET "status" = 'RUNNING',
           "lockedAt" = (now() AT TIME ZONE 'UTC'),
           "lockedBy" = $1,
           "attempts" = "attempts" + 1,
           "progressJson" = NULL
     WHERE "id" = (
       SELECT w."id"
         FROM "WorkItem" w
        WHERE w."status" = 'QUEUED'
          AND w."runAfter" <= (now() AT TIME ZONE 'UTC')
          AND w."type" IN (${placeholders})
        ORDER BY w."priority", w."createdAt"
        FOR UPDATE SKIP LOCKED
        LIMIT 1)
     RETURNING *`;
  const rows = await prisma.$queryRawUnsafe(sql, workerId, ...INLINE_RUNNER_TYPES);
  if (!rows?.length) return null;
  const row = rows[0];
  return { ...row, lockedAt: row.lockedAt ? new Date(row.lockedAt) : null };
}

/**
 * Claim one job and run it. For tests to drive the runner deterministically. In production, each slot in the
 * background loop calls this in order.
 * @param {{workerId:string, handlers:object, signal?:AbortSignal}} ctx
 * @returns {Promise<object|null>} the processed item, or null when nothing was ready
 */
export async function runOneInline({ workerId, handlers, signal }) {
  const item = await claimInline(workerId);
  if (!item) return null;
  const { runItem } = await import("./worker.js");
  try {
    await runItem(item, { workerId, handlers, shutdownSignal: signal ?? new AbortController().signal });
  } catch (err) {
    logger.error("worker", "Inline runner item crashed", { detail: err?.message, type: item.type, id: item.id });
  }
  return item;
}

/**
 * Start the inline runner on this web process (idempotent; no-op in Vitest). Call this from any mall lib file;
 * module-load is enough because the call is cheap and only one runner starts per process.
 * @returns {{workerId:string, shutdown:()=>Promise<number>}|null}
 */
export function ensureInlineRunner() {
  if (process.env.VITEST) return null;
  if (process.env.CP_INLINE_RUNNER === "off") return null;
  if (globalThis[STATE]) return globalThis[STATE];
  const state = createRunner();
  globalThis[STATE] = state;
  for (const sig of ["SIGTERM", "SIGINT"]) {
    process.once(sig, () => state.shutdown().catch((err) => logger.error("worker", "Inline runner shutdown failed", { detail: err?.message })));
  }
  return state;
}

/** For tests: stop the global runner, if any, and hand its items back. */
export async function _stopInlineRunner() {
  const state = globalThis[STATE];
  if (!state) return 0;
  const n = await state.shutdown();
  globalThis[STATE] = undefined;
  return n;
}

function createRunner() {
  const workerId = `${INLINE_WORKER_PREFIX}${process.pid}:${randomBytes(3).toString("hex")}`;
  const version = process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 12) || "web";
  const controller = new AbortController();
  let stopped = false;

  const handlersPromise = import("./handlers/index.js").then((m) => m.HANDLERS);

  async function slot() {
    const [handlers, { runItem }] = await Promise.all([handlersPromise, import("./worker.js")]);
    while (!controller.signal.aborted) {
      let item = null;
      try {
        item = await claimInline(workerId);
      } catch (err) {
        logger.error("worker", "Inline runner claim failed", { detail: err?.message });
      }
      if (!item) {
        await sleep(POLL_MS, controller.signal);
        continue;
      }
      try {
        await runItem(item, { workerId, handlers, shutdownSignal: controller.signal });
      } catch (err) {
        logger.error("worker", "Inline runner item crashed", { detail: err?.message, type: item.type, id: item.id });
      }
    }
  }

  async function writeBeat() {
    await prisma.workerHeartbeat.upsert({ where: { id: workerId }, create: { id: workerId, seenAt: new Date(), version }, update: { seenAt: new Date(), version } }).catch(() => {});
  }
  async function heartbeat() {
    await writeBeat();
    while (!controller.signal.aborted) {
      await sleep(HEARTBEAT_MS, controller.signal);
      if (controller.signal.aborted) break;
      await writeBeat();
    }
  }

  async function sweep() {
    while (!controller.signal.aborted) {
      await sleep(STALE_SWEEP_MS, controller.signal);
      if (controller.signal.aborted) break;
      try {
        await recoverStaleLocks();
      } catch (err) {
        logger.error("worker", "Inline runner stale-lock sweep failed", { detail: err?.message });
      }
    }
  }

  const slots = Promise.all([...Array.from({ length: INLINE_RUNNER_CONCURRENCY }, () => slot()), heartbeat(), sweep()]);

  async function shutdown() {
    if (stopped) return 0;
    stopped = true;
    controller.abort();
    await Promise.race([slots, sleep(SHUTDOWN_WAIT_MS, new AbortController().signal)]);
    return requeueWorkerItems(workerId).catch(() => 0);
  }
  return { workerId, shutdown };
}
