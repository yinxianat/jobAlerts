/**
 * Scheduler hooks called by Platform's tick (src/lib/jobs/scheduler.js; Brief v1 change 25).
 * `createDailyRun` creates the day's run **and** every source.check item inside the caller's
 * transaction, keyed `daily:<localDate>`, so two schedulers (a deploy overlap) make one run, and
 * a crash can never leave a run without its items. Active checks are adopted, not duplicated.
 */
import prisma from "../../db.js";
import { enqueue } from "../queue.js";
import { activeSourceIds, createRunWithChecks, sweepUnfinishedRuns } from "../../sources/runs.js";
import { PRIORITY, WORK_TYPES } from "../../catalog/index.js";
import { RUN_TX } from "../../timeouts.js";

/**
 * @param {{localDate:string, tx?:object}} input `tx` is the scheduler's transaction; without it
 *   one is opened here
 * @returns {Promise<{checkRunId:string, created:boolean}>}
 */
export async function createDailyRun({ localDate, tx }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(localDate))) throw new Error("createDailyRun expects localDate YYYY-MM-DD");
  const run = async (db) => {
    const sourceIds = await activeSourceIds({ db });
    const r = await createRunWithChecks({ db, trigger: "SCHEDULED", localDate, sourceIds, scheduleKey: `daily:${localDate}` });
    return { checkRunId: r.checkRunId, created: r.created };
  };
  return tx ? run(tx) : prisma.$transaction(run, RUN_TX);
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
