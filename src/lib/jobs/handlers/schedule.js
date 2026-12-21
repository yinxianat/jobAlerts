/**
 * Scheduler hooks called by Platform's tick (src/lib/jobs/scheduler.js; Brief v1 change 25).
 * `createDailyRun` creates the day's run **and** every source.check item inside the caller's
 * transaction, keyed `daily:<localDate>`, so two schedulers (a deploy overlap) make one run, and
 * a crash can never leave a run without its items. Active checks are joined (a CheckRunSource row
 * points at them), not duplicated (S-1).
 */
import prisma from "../../db.js";
import { enqueue } from "../queue.js";
import { activeSourceIds, createRunWithChecks, finishRunIfDone, sweepUnfinishedRuns } from "../../sources/runs.js";
import { PRIORITY, WORK_TYPES } from "../../catalog/index.js";
import { RUN_TX } from "../../timeouts.js";
import { enqueueDailyTalks as makeDailyTalks } from "../../mall/talk.js";

/**
 * @param {{localDate:string, tx?:object}} input `tx` is the scheduler's transaction; without it
 *   one is opened here. With `tx`, the caller re-evaluates the run after its commit
 *   (`finishRunIfDone`), as the scheduler does.
 * @returns {Promise<{checkRunId:string, created:boolean}>}
 */
export async function createDailyRun({ localDate, tx }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(localDate))) throw new Error("createDailyRun expects localDate YYYY-MM-DD");
  const run = async (db) => {
    const sourceIds = await activeSourceIds({ db });
    const r = await createRunWithChecks({ db, trigger: "SCHEDULED", localDate, sourceIds, scheduleKey: `daily:${localDate}` });
    return { checkRunId: r.checkRunId, created: r.created };
  };
  if (tx) return run(tx);
  const out = await prisma.$transaction(run, RUN_TX);
  if (out.created) await finishRunIfDone(out.checkRunId);
  return out;
}

/**
 * Re-evaluate a run once the transaction that created it has committed (S-1): a match item of a
 * check it joined may have finished while that transaction was open.
 * @param {{checkRunId:string}} input
 * @returns {Promise<void>}
 */
export async function afterDailyRunCommitted({ checkRunId }) {
  await finishRunIfDone(checkRunId);
}

/**
 * Enqueue the nightly purge (dated, global key). Skipped when a purge for that date exists in
 * any status, so a worker restart after it finished doesn't purge again (ENG-R1-11).
 * @param {{localDate:string}} input
 * @returns {Promise<void>}
 */
export async function enqueueMaintenance({ localDate }) {
  if (await prisma.workItem.findFirst({ where: { dedupeKey: `purge:${localDate}` }, select: { id: true } })) return;
  await enqueue(WORK_TYPES.MAINTENANCE_PURGE, { localDate }, { dedupeKey: `purge:${localDate}`, priority: PRIORITY.PURGE, scheduled: true, userInitiated: false });
}

/**
 * Repair and finish runs whose checks ended without recording (R2-5). Called every scheduler tick.
 * @param {{now?:Date}} [options]
 * @returns {Promise<{repaired:number, finished:number}>}
 */
export async function sweepRuns({ now } = {}) {
  return sweepUnfinishedRuns({ now });
}

/**
 * Skill Mall daily talks (2026-12-21): today's talk for each room opened in the last 7 days, made in the background
 * at 06:00 so it's ready when the user looks. Idempotent per room and day.
 * @param {{localDate:string, now?:Date}} input
 * @returns {Promise<{created:number}>}
 */
export async function enqueueDailyTalks({ localDate, now }) {
  return makeDailyTalks({ localDate, now });
}
