/**
 * `source.check` handler: payload `{sourceId, acceptDrop?, actorId?}`. The runs it serves are the
 * CheckRunSource rows that point at the item (S-1, ENG-P2-2).
 * Runs `checkSource`; the `match.posting` items for new and changed postings are enqueued, and
 * linked to this check (`MatchLink.checkItemId`), **inside the diff transaction** (R2-7, ENG-R1-3),
 * so a crash between the diff and the enqueue can't lose them. Then `settleCheck` writes one
 * SourceCheck per run the check serves and finishes each run if it can be.
 *
 * `recordTerminalFailure(item, error)` is the hook Platform's queue calls when a `source.check`
 * item ends FAILED without its handler recording (handler error, timeout, stale lock): the item
 * is settled FAILED for every run it serves and the source records the failure (R2-5, ENG-R1-2).
 */
import { WorkError, enqueue } from "../queue.js";
import { checkSource, recordFailure } from "../../sources/runner.js";
import { isCheckSettled, linkMatchItemsToCheck, markRunsStarted, settleCheck, settleFromPrior, sourceCodeFor } from "../../sources/runs.js";
import { sourceErrorMessage } from "../../sources/errors.js";
import { PRIORITY, WORK_TYPES } from "../../catalog/index.js";
import { localDate } from "../../time.js";
import prisma from "../../db.js";

const MATCH_CHUNK = 500;

/**
 * @param {{id:string, payload:object, attempts:number, maxAttempts:number}} item
 * @param {{signal:AbortSignal, progress:(o:object)=>Promise<unknown>, deadlineAt?:number}} ctx
 * @returns {Promise<object>} result JSON
 */
export async function sourceCheckHandler(item, ctx) {
  const p = item.payload ?? {};
  if (typeof p.sourceId !== "string") throw new WorkError("invalid_input", "This check has no source.", { retryable: false });
  // A crash after settling must not record the check twice. A settled item still gives its result
  // to any run that joined it after the settlement (LEGACY, ENG-S1-4: an item sealed by the
  // phase-1a worker and joined by the new web; a no-op otherwise).
  if (await isCheckSettled(item.id)) {
    await settleFromPrior(item.id);
    return { sourceId: p.sourceId, alreadyRecorded: true };
  }
  await markRunsStarted({ workItemId: item.id });

  const res = await checkSource(p.sourceId, {
    workItemId: item.id,
    signal: ctx.signal,
    deadlineAt: ctx.deadlineAt,
    finalAttempt: item.attempts >= item.maxAttempts,
    acceptDrop: p.acceptDrop === true,
    actorId: typeof p.actorId === "string" ? p.actorId : null,
    onDiff: async (tx, { newIds, changedIds }) => {
      const postingIds = [...newIds, ...changedIds];
      const matchItemIds = [];
      for (let i = 0; i < postingIds.length; i += MATCH_CHUNK) {
        const { id } = await enqueue(WORK_TYPES.MATCH_POSTING, { postingIds: postingIds.slice(i, i + MATCH_CHUNK) }, { priority: PRIORITY.MATCH, requestedById: null, userInitiated: false, tx });
        matchItemIds.push(id);
      }
      await linkMatchItemsToCheck(tx, { checkItemId: item.id, matchItemIds });
    },
  });
  if (res.deferred) throw new WorkError(res.errorCode, sourceErrorMessage(res.errorCode), { retryable: true });

  await settleCheck({
    workItemId: item.id,
    sourceId: p.sourceId,
    outcome: res.outcome,
    errorCode: res.errorCode ?? null,
    httpStatus: res.httpStatus ?? null,
    jobCount: res.jobCount ?? null,
    complete: res.complete ?? true,
    newCount: res.newCount,
    closedCount: res.closedCount,
    durationMs: res.durationMs,
  });
  return { sourceId: p.sourceId, outcome: res.outcome, errorCode: res.errorCode ?? null, newCount: res.newCount, closedCount: res.closedCount, jobCount: res.jobCount ?? null };
}

/**
 * Terminal-failure hook for `source.check` (R2-5). Idempotent: a settled item is left alone, and
 * `settleCheck` itself settles an item at most once.
 * @param {{id:string, payload:object}} item the item that just became FAILED
 * @param {{code?:string}} error the work error
 * @returns {Promise<void>}
 */
export async function recordTerminalFailure(item, error) {
  const fresh = await prisma.workItem.findUnique({ where: { id: item.id }, select: { payload: true } });
  const p = fresh?.payload ?? item.payload ?? {};
  if (typeof p.sourceId !== "string") return;
  if (await isCheckSettled(item.id)) {
    await settleFromPrior(item.id); // LEGACY (ENG-S1-4); a no-op otherwise
    return;
  }
  const code = sourceCodeFor(error?.code);
  const source = await prisma.companySource.findUnique({ where: { id: p.sourceId } });
  if (source) await recordFailure(source, { code, detail: `work:${error?.code ?? "failed"}` }, { localDate: localDate() });
  await settleCheck({ workItemId: item.id, sourceId: p.sourceId, outcome: "FAILED", errorCode: code, complete: false });
}
