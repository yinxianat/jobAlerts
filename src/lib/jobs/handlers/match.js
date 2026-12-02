/**
 * Matching handlers (Brief v1 change 30): `match.posting {postingIds, runIds?}` fans out to every
 * watcher, `match.watch {userId, companyId}` scores a newly watched company, `match.rescore
 * {userId}` re-scores after a profile change. Each reports `progress.finished` before trying to
 * finish its runs, so a concurrent finisher never counts it as pending.
 */
import { WorkError } from "../queue.js";
import { matchCompanyForUser, matchPostings, rescoreUser } from "../../matching/service.js";
import { finishRunIfDone } from "../../sources/runs.js";

async function finishRuns(item, ctx) {
  const runIds = Array.isArray(item.payload?.runIds) ? item.payload.runIds : [];
  if (runIds.length === 0) return;
  await ctx.progress({ finished: true }).catch(() => {});
  for (const runId of runIds) await finishRunIfDone(runId, { excludeItemId: item.id });
}

async function withRunBookkeeping(item, ctx, fn) {
  try {
    const result = await fn();
    await finishRuns(item, ctx);
    return result;
  } catch (err) {
    // On the last attempt the item is about to fail for good: let its runs finish without it.
    if (item.attempts >= item.maxAttempts) await finishRuns(item, ctx).catch(() => {});
    throw err;
  }
}

/** @param {{id:string, payload:object, attempts:number, maxAttempts:number}} item @param {object} ctx @returns {Promise<object>} */
export async function matchPostingHandler(item, ctx) {
  const ids = item.payload?.postingIds ?? (item.payload?.postingId ? [item.payload.postingId] : null);
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string")) throw new WorkError("invalid_input", "Nothing to match.", { retryable: false });
  return withRunBookkeeping(item, ctx, () => matchPostings(ids));
}

/** @param {{id:string, payload:object, attempts:number, maxAttempts:number}} item @param {object} ctx @returns {Promise<object>} */
export async function matchWatchHandler(item, ctx) {
  const { userId, companyId } = item.payload ?? {};
  if (typeof userId !== "string" || typeof companyId !== "string") throw new WorkError("invalid_input", "Nothing to match.", { retryable: false });
  return withRunBookkeeping(item, ctx, () => matchCompanyForUser(userId, companyId));
}

/** @param {{id:string, payload:object, attempts:number, maxAttempts:number}} item @param {object} ctx @returns {Promise<object>} */
export async function matchRescoreHandler(item, ctx) {
  const { userId } = item.payload ?? {};
  if (typeof userId !== "string") throw new WorkError("invalid_input", "Nothing to match.", { retryable: false });
  return withRunBookkeeping(item, ctx, () => rescoreUser(userId));
}
