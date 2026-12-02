/**
 * `source.check` handler: payload `{sourceId, runIds:[…], acceptDrop?, actorId?}`.
 * Runs `checkSource`; the `match.posting` items for new and changed postings are enqueued
 * **inside the diff transaction** (R2-7, ENG-R1-3), so a crash between the diff and the enqueue
 * can't lose them. Then one SourceCheck per adopting run is recorded and the item sealed, and
 * each run is finished if it can be.
 *
 * `recordTerminalFailure(item, error)` is the hook Platform's queue calls when a `source.check`
 * item ends FAILED without its handler recording (handler error, timeout, stale lock): every
 * adopting run gets a FAILED SourceCheck and the source records the failure (R2-5, ENG-R1-2).
 */
import { WorkError, enqueue } from "../queue.js";
import { checkSource, recordFailure } from "../../sources/runner.js";
import { finishRunIfDone, markRunsStarted, recordCheckForRuns, sourceCodeFor } from "../../sources/runs.js";
import { sourceErrorMessage } from "../../sources/errors.js";
import { PRIORITY, WORK_TYPES } from "../../catalog/index.js";
import { localDate } from "../../time.js";
import prisma from "../../db.js";

const MATCH_CHUNK = 500;

async function currentRunIds(db, itemId, fallback) {
  const row = itemId ? await db.workItem.findUnique({ where: { id: itemId }, select: { payload: true } }) : null;
  const ids = Array.isArray(row?.payload?.runIds) ? row.payload.runIds : [];
  return [...new Set([...(fallback ?? []), ...ids])];
}

/**
 * @param {{id:string, payload:object, attempts:number, maxAttempts:number}} item
 * @param {{signal:AbortSignal, progress:(o:object)=>Promise<unknown>, deadlineAt?:number}} ctx
 * @returns {Promise<object>} result JSON
 */
export async function sourceCheckHandler(item, ctx) {
  const p = item.payload ?? {};
  if (typeof p.sourceId !== "string") throw new WorkError("invalid_input", "This check has no source.", { retryable: false });
  // A crash after sealing must not record the check twice.
  if (p.sealed) return { sourceId: p.sourceId, alreadyRecorded: true };
  const runIds = Array.isArray(p.runIds) ? p.runIds : [];
  await markRunsStarted(runIds);

  const res = await checkSource(p.sourceId, {
    runIds,
    signal: ctx.signal,
    deadlineAt: ctx.deadlineAt,
    finalAttempt: item.attempts >= item.maxAttempts,
    acceptDrop: p.acceptDrop === true,
    actorId: typeof p.actorId === "string" ? p.actorId : null,
    onDiff: async (tx, { newIds, changedIds }) => {
      const postingIds = [...newIds, ...changedIds];
      if (postingIds.length === 0) return;
      const ids = await currentRunIds(tx, item.id, runIds);
      for (let i = 0; i < postingIds.length; i += MATCH_CHUNK) {
        await enqueue(WORK_TYPES.MATCH_POSTING, { postingIds: postingIds.slice(i, i + MATCH_CHUNK), runIds: ids }, { priority: PRIORITY.MATCH, requestedById: null, userInitiated: false, tx });
      }
    },
  });
  if (res.deferred) throw new WorkError(res.errorCode, sourceErrorMessage(res.errorCode), { retryable: true });

  const ids = await currentRunIds(prisma, item.id, runIds);
  const recorded = await recordCheckForRuns({
    workItemId: item.id,
    sourceId: p.sourceId,
    runIds: ids,
    outcome: res.outcome,
    errorCode: res.errorCode ?? null,
    httpStatus: res.httpStatus ?? null,
    jobCount: res.jobCount ?? null,
    complete: res.complete ?? true,
    newCount: res.newCount,
    closedCount: res.closedCount,
    durationMs: res.durationMs,
  });
  for (const runId of recorded) await finishRunIfDone(runId, { excludeItemId: item.id });
  return { sourceId: p.sourceId, outcome: res.outcome, errorCode: res.errorCode ?? null, newCount: res.newCount, closedCount: res.closedCount, jobCount: res.jobCount ?? null };
}

/**
 * Terminal-failure hook for `source.check` (R2-5). Idempotent: a sealed item (its checks are
 * recorded) is left alone, and runs that already have a check for this source are skipped.
 * @param {{id:string, payload:object}} item the item that just became FAILED
 * @param {{code?:string}} error the work error
 * @returns {Promise<void>}
 */
export async function recordTerminalFailure(item, error) {
  const fresh = await prisma.workItem.findUnique({ where: { id: item.id }, select: { payload: true } });
  const p = fresh?.payload ?? item.payload ?? {};
  if (p.sealed || typeof p.sourceId !== "string") return;
  const code = sourceCodeFor(error?.code);
  const source = await prisma.companySource.findUnique({ where: { id: p.sourceId } });
  if (source) await recordFailure(source, { code, detail: `work:${error?.code ?? "failed"}` }, { localDate: localDate() });
  const recorded = await recordCheckForRuns({ workItemId: item.id, sourceId: p.sourceId, runIds: Array.isArray(p.runIds) ? p.runIds : [], outcome: "FAILED", errorCode: code, complete: false });
  for (const runId of recorded) await finishRunIfDone(runId, { excludeItemId: item.id });
}
