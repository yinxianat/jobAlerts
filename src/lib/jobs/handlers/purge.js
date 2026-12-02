/**
 * `maintenance.purge` handler: retention per plan §6 (AHA §C3). SourceCheck 180 days, finished
 * WorkItem 30 days, AiCall 180 days, EmailToken 7 days after expiry, revoked/expired Session 30
 * days, resolved LogEntry 90 days; descriptions of postings closed > 365 days ago are nulled
 * (postings themselves are kept for Market Pulse). Self-registered accounts that never verified
 * and never set a password are deleted after 7 days (users are created at register; accepted
 * drift, round 2). Also finishes runs whose finisher crashed.
 * Deletes go in batches so one purge never holds a long lock.
 */
import prisma from "../../db.js";
import { sweepUnfinishedRuns } from "../../sources/runs.js";

const DAY = 86_400_000;
const BATCH = 5000;

/** Retention windows in days (plan §6). */
export const RETENTION_DAYS = Object.freeze({ unverifiedUser: 7, sourceCheck: 180, workItem: 30, aiCall: 180, emailTokenAfterExpiry: 7, session: 30, resolvedLog: 90, closedDescription: 365 });

async function batchedDelete(table, whereSql, signal) {
  let total = 0;
  for (;;) {
    if (signal?.aborted) break;
    const n = await prisma.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "id" IN (SELECT "id" FROM "${table}" WHERE ${whereSql} LIMIT ${BATCH})`);
    total += n;
    if (n < BATCH) break;
  }
  return total;
}

/**
 * @param {{payload?:object}} item
 * @param {{signal?:AbortSignal}} ctx
 * @returns {Promise<object>} rows affected per table
 */
export async function purgeHandler(item, ctx = {}) {
  const now = Date.now();
  const iso = (days) => new Date(now - days * DAY).toISOString();
  const s = ctx.signal;
  const out = {};
  // Table names and dates are constants built here, never request data.
  out.sourceCheck = await batchedDelete("SourceCheck", `"createdAt" < '${iso(RETENTION_DAYS.sourceCheck)}'`, s);
  out.workItem = await batchedDelete("WorkItem", `"status" IN ('DONE','FAILED','CANCELLED') AND COALESCE("finishedAt", "createdAt") < '${iso(RETENTION_DAYS.workItem)}'`, s);
  out.aiCall = await batchedDelete("AiCall", `"createdAt" < '${iso(RETENTION_DAYS.aiCall)}'`, s);
  out.emailToken = await batchedDelete("EmailToken", `"expiresAt" < '${iso(RETENTION_DAYS.emailTokenAfterExpiry)}'`, s);
  out.session = await batchedDelete("Session", `("revokedAt" IS NOT NULL AND "revokedAt" < '${iso(RETENTION_DAYS.session)}') OR "expiresAt" < '${iso(RETENTION_DAYS.session)}'`, s);
  out.logEntry = await batchedDelete("LogEntry", `"resolvedAt" IS NOT NULL AND "resolvedAt" < '${iso(RETENTION_DAYS.resolvedLog)}'`, s);
  out.descriptionsNulled = await prisma.jobPosting.updateMany({ where: { closedAt: { lt: new Date(now - RETENTION_DAYS.closedDescription * DAY) }, descriptionText: { not: null } }, data: { descriptionText: null } }).then((r) => r.count);
  out.unverifiedUsers = await prisma.user.deleteMany({
    where: { selfRegistered: true, emailVerifiedAt: null, passwordHash: null, createdAt: { lt: new Date(now - RETENTION_DAYS.unverifiedUser * DAY) } },
  }).then((r) => r.count);
  out.runsFinished = (await sweepUnfinishedRuns()).finished;
  return out;
}
