/**
 * Worker loop (plan §19.2, Brief v1 changes 17, 28 and 33). Plain Node, started by
 * scripts/worker.mjs.
 *
 * - Waits until every prisma/migrations/* folder is applied before claiming, writing the
 *   heartbeat version "waiting_for_migrations" meanwhile (health shows degraded).
 * - WORKER_CONCURRENCY slots (default 4). With more than one slot, slot 0 claims scheduled
 *   work only, so user requests can't starve the daily run.
 * - Each handler gets an AbortSignal for its type's timeout, counted from claim. Cancellation
 *   is polled and aborts the signal too.
 * - Heartbeat every 30 s; scheduler tick and stale-lock recovery every 60 s.
 * - SIGTERM: stop claiming, abort handler signals, wait up to 15 s, re-queue what's left.
 * - After an item's DONE write commits, its type's done hook runs (`onDone`, from `complete()`;
 *   S-1): the check runs it belongs to are re-evaluated. A FAILED item runs its terminal hook.
 *   `runWorker` refuses to start unless the done hooks are registered (ENG-S1-6).
 */
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import prisma from "../db.js";
import { intFromEnv } from "../env.js";
import { logger } from "../logger.js";
import { redact } from "../redact.js";
import { HANDLERS, TERMINAL_FAILURE_HOOKS } from "./handlers/index.js";
import {
  CANCEL_POLL_MS, WORKER_POLL_MS, WORKER_HEARTBEAT_MS, WORKER_SHUTDOWN_WAIT_MS, MIGRATION_POLL_MS, SCHEDULER_TICK_MS,
} from "../timeouts.js";
import { WAITING_VERSION, assertDoneHooks, claimNext, itemTimeoutMs, complete, fail, isCancelled, setProgress, recoverStaleLocks, requeueWorkerItems, WorkError } from "./queue.js";
import { createScheduler } from "./scheduler.js";

export { WAITING_VERSION };

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../prisma/migrations");

/** @returns {number} WORKER_CONCURRENCY clamped 1..16 (default 4) */
export function workerConcurrency() {
  return intFromEnv("WORKER_CONCURRENCY", { fallback: 4, min: 1, max: 16 });
}

/**
 * Migration folders that the database hasn't finished applying.
 * @param {{dir?:string, db?:object}} [options]
 * @returns {Promise<string[]>}
 */
export async function pendingMigrations({ dir = MIGRATIONS_DIR, db = prisma } = {}) {
  const expected = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  let applied = [];
  try {
    applied = await db.$queryRaw`SELECT "migration_name" FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`;
  } catch {
    return expected; // no migrations table yet
  }
  const done = new Set(applied.map((r) => r.migration_name));
  return expected.filter((name) => !done.has(name));
}

/**
 * @param {string} workerId
 * @param {string} version
 * @returns {Promise<void>}
 */
export async function writeHeartbeat(workerId, version) {
  await prisma.workerHeartbeat.upsert({ where: { id: workerId }, create: { id: workerId, seenAt: new Date(), version }, update: { seenAt: new Date(), version } });
}

/**
 * Run the terminal-failure hook for an item that just became FAILED (R2-5). Never throws.
 * @param {object} item
 * @param {{code:string, message:string}} error
 * @param {Record<string, Function>} [hooks]
 * @returns {Promise<void>}
 */
export async function onTerminalFailure(item, error, hooks = TERMINAL_FAILURE_HOOKS) {
  const hook = hooks[item.type];
  if (typeof hook !== "function") return;
  try {
    await hook(item, error);
  } catch (err) {
    logger.error("worker", "Terminal failure hook failed", { type: item.type, id: item.id, detail: redact(err?.message ?? String(err)) });
  }
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

/**
 * Run one claimed item to completion. Never throws.
 * @param {object} item claimed WorkItem
 * @param {{workerId:string, handlers:Record<string, Function>, shutdownSignal?:AbortSignal}} context
 * @returns {Promise<"done"|"retrying"|"failed"|"ignored">}
 */
export async function runItem(item, context) {
  const outcome = await runHandler(item, context);
  if (outcome.state === "failed") await onTerminalFailure(item, outcome.error, context.failureHooks);
  return outcome.state;
}

async function failWith(item, error, workerId) {
  return { state: await fail(item.id, error, { workerId }), error };
}

async function runHandler(item, { workerId, handlers, shutdownSignal }) {
  const handler = handlers[item.type];
  if (typeof handler !== "function") {
    return failWith(item, { code: "no_handler", message: "This kind of task can't run yet. Tell the administrator.", retryable: true }, workerId);
  }
  const timeoutMs = itemTimeoutMs(item); // the type's timeout; 120 s for a generic-page check (R8)
  const deadlineAt = new Date(item.lockedAt ?? Date.now()).getTime() + timeoutMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new WorkError("work_timeout", "This took too long, so we stopped it. Try again.", { retryable: true })), Math.max(1, deadlineAt - Date.now()));
  const onShutdown = () => controller.abort(new WorkError("worker_shutdown", "The background worker restarted. Your task will run again shortly.", { retryable: true }));
  shutdownSignal?.addEventListener("abort", onShutdown, { once: true });
  const cancelPoll = setInterval(() => {
    isCancelled(item.id).then((c) => c && controller.abort(new WorkError("work_cancelled", "This task was cancelled."))).catch(() => {});
  }, CANCEL_POLL_MS);

  const ctx = {
    signal: controller.signal,
    workerId,
    deadlineAt,
    progress: (obj) => setProgress(item.id, workerId, obj),
    isCancelled: () => isCancelled(item.id),
  };
  try {
    const result = await handler(item, ctx);
    if (controller.signal.aborted) throw controller.signal.reason;
    return { state: (await complete(item.id, result, { workerId })) ? "done" : "ignored" };
  } catch (thrown) {
    const err = controller.signal.aborted && controller.signal.reason instanceof WorkError ? controller.signal.reason : thrown;
    if (err instanceof WorkError) {
      // Cancelled: already final. Shutdown: left RUNNING for requeueWorkerItems, so a 1-attempt item isn't failed by a deploy.
      if (err.code === "work_cancelled" || err.code === "worker_shutdown") return { state: "ignored" };
      return failWith(item, { code: err.code, message: err.message, retryable: err.retryable }, workerId);
    }
    logger.error("worker", "Work handler threw unexpectedly", { type: item.type, id: item.id, detail: redact(err?.message ?? String(err)) });
    return failWith(item, { code: "work_failed", message: "This task failed. Try again.", retryable: true }, workerId);
  } finally {
    clearTimeout(timer);
    clearInterval(cancelPoll);
    shutdownSignal?.removeEventListener("abort", onShutdown);
  }
}

/**
 * Start the worker. Resolves after a graceful shutdown.
 * @param {{workerId:string, version:string, concurrency?:number, signal:AbortSignal, handlers?:Record<string, Function>, scheduler?:{tick:Function}}} options
 *   `signal` aborts on SIGTERM; `handlers`/`scheduler` override the real ones (tests)
 * @returns {Promise<{requeued:number}>}
 */
export async function runWorker({ workerId, version, concurrency = workerConcurrency(), signal, handlers, scheduler = createScheduler() }) {
  // ENG-S1-6: without the done hooks, check runs would finish only through the sweep. Fail loudly.
  assertDoneHooks();
  while (!signal.aborted) {
    const pending = await pendingMigrations().catch(() => ["unknown"]);
    if (pending.length === 0) break;
    await writeHeartbeat(workerId, WAITING_VERSION).catch(() => {});
    console.log("[worker] waiting for migrations to be applied");
    await sleep(MIGRATION_POLL_MS, signal);
  }
  if (signal.aborted) return { requeued: 0 };

  const map = handlers ?? HANDLERS; // static import (R2-24): a broken handler module fails worker start
  await writeHeartbeat(workerId, version).catch((err) => logger.error("worker", "Heartbeat write failed", { detail: err?.message }));
  const heartbeat = setInterval(() => {
    writeHeartbeat(workerId, version).catch((err) => logger.error("worker", "Heartbeat write failed", { detail: err?.message }));
  }, WORKER_HEARTBEAT_MS);

  const housekeeping = async () => {
    await scheduler.tick().catch((err) => logger.error("worker", "Scheduler tick failed", { detail: err?.message }));
    await recoverStaleLocks({ onFailed: (item, error) => onTerminalFailure(item, error) }).catch((err) => logger.error("worker", "Stale lock recovery failed", { detail: err?.message }));
  };
  housekeeping();
  const ticker = setInterval(housekeeping, SCHEDULER_TICK_MS);

  const slot = async (index) => {
    const scheduledOnly = concurrency > 1 && index === 0;
    while (!signal.aborted) {
      let item = null;
      try {
        item = await claimNext(workerId, { scheduledOnly });
      } catch (err) {
        logger.error("worker", "Claim failed", { detail: err?.message });
      }
      if (!item) {
        await sleep(WORKER_POLL_MS, signal);
        continue;
      }
      await runItem(item, { workerId, handlers: map, shutdownSignal: signal });
    }
  };
  const slots = Promise.all(Array.from({ length: concurrency }, (_, i) => slot(i)));

  await new Promise((resolve) => (signal.aborted ? resolve() : signal.addEventListener("abort", resolve, { once: true })));
  clearInterval(ticker);
  clearInterval(heartbeat);
  await Promise.race([slots, sleep(WORKER_SHUTDOWN_WAIT_MS)]);
  const requeued = await requeueWorkerItems(workerId).catch(() => 0);
  return { requeued };
}
