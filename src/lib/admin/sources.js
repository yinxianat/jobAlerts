/**
 * Admin actions on shared sources and runs (FE-10). Both write AdminAudit.
 * - A global pause sets CompanySource.adminPausedAt: no daily or manual check runs it, whatever
 *   its watchers say (Features' createDailyRun filters `adminPausedAt IS NULL`).
 * - "Re-run failed" checks a run's FAILED and SUSPICIOUS sources again as a new MANUAL run,
 *   through Features' createRunWithChecks, so dedupe and joining active checks behave exactly as
 *   for Check now.
 */
import prisma from "../db.js";
import { localDate } from "../time.js";
import { createRunWithChecks, finishRunIfDone } from "../sources/runs.js";
import { RUN_TX } from "../timeouts.js";


/**
 * @param {{sourceId:string, paused:boolean, actorId:string}} input
 * @returns {Promise<{ok:true, source:{id:string, adminPausedAt:string|null}}|{ok:false, code:"not_found"}>}
 */
export async function setSourceAdminPause({ sourceId, paused, actorId }) {
  return prisma.$transaction(async (tx) => {
    const source = await tx.companySource.findUnique({ where: { id: sourceId }, select: { id: true, adminPausedAt: true } });
    if (!source) return { ok: false, code: "not_found" };
    let adminPausedAt = source.adminPausedAt;
    if (paused !== Boolean(source.adminPausedAt)) {
      adminPausedAt = paused ? new Date() : null;
      await tx.companySource.update({ where: { id: sourceId }, data: { adminPausedAt, adminPausedById: paused ? actorId : null } });
      await tx.adminAudit.create({ data: { actorId, action: paused ? "source.pause" : "source.unpause", targetType: "CompanySource", targetId: sourceId } });
    }
    return { ok: true, source: { id: sourceId, adminPausedAt: adminPausedAt ? adminPausedAt.toISOString() : null } };
  });
}

/**
 * @param {{runId:string, actorId:string}} input
 * @returns {Promise<{ok:true, checkRunId:string|null, sources:number, skippedPaused:number}|{ok:false, code:"not_found"}>}
 */
export async function rerunFailedSources({ runId, actorId }) {
  const run = await prisma.checkRun.findUnique({ where: { id: runId }, select: { id: true } });
  if (!run) return { ok: false, code: "not_found" };
  const checks = await prisma.sourceCheck.findMany({ where: { runId, outcome: { in: ["FAILED", "SUSPICIOUS"] } }, select: { sourceId: true }, distinct: ["sourceId"] });
  const candidates = checks.map((c) => c.sourceId);
  const live = candidates.length
    ? (await prisma.companySource.findMany({ where: { id: { in: candidates }, adminPausedAt: null }, select: { id: true } })).map((s) => s.id)
    : [];
  if (live.length === 0) return { ok: true, checkRunId: null, sources: 0, skippedPaused: candidates.length };
  const created = await prisma.$transaction(async (tx) => {
    const r = await createRunWithChecks({ db: tx, trigger: "MANUAL", localDate: localDate(), sourceIds: live, requestedById: actorId });
    await tx.adminAudit.create({ data: { actorId, action: "run.rerun_failed", targetType: "CheckRun", targetId: runId, detailJson: { newRunId: r.checkRunId, sources: live.length } } });
    return r;
  }, RUN_TX);
  await finishRunIfDone(created.checkRunId); // S-1: re-evaluate once the run's rows are committed
  return { ok: true, checkRunId: created.checkRunId, sources: live.length, skippedPaused: candidates.length - live.length };
}
