/**
 * Matching handlers (Brief v1 change 30): `match.posting {postingIds}` fans out to every watcher,
 * `match.watch {userId, companyId}` scores a newly watched company, `match.rescore {userId}`
 * re-scores after a profile change. They do no run bookkeeping (S-1, ENG-P2-3): a run that waits
 * for a match item is linked to it by `MatchLink`, and is re-evaluated by the queue's done hook
 * after the item's DONE write commits, or by the terminal-failure hook when it fails for good.
 */
import { WorkError } from "../queue.js";
import { matchCompanyForUser, matchPostings, rescoreUser } from "../../matching/service.js";

/** @param {{id:string, payload:object}} item @returns {Promise<object>} */
export async function matchPostingHandler(item) {
  const ids = item.payload?.postingIds ?? (item.payload?.postingId ? [item.payload.postingId] : null);
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string")) throw new WorkError("invalid_input", "Nothing to match.", { retryable: false });
  return matchPostings(ids);
}

/** @param {{id:string, payload:object}} item @returns {Promise<object>} */
export async function matchWatchHandler(item) {
  const { userId, companyId } = item.payload ?? {};
  if (typeof userId !== "string" || typeof companyId !== "string") throw new WorkError("invalid_input", "Nothing to match.", { retryable: false });
  return matchCompanyForUser(userId, companyId);
}

/** @param {{id:string, payload:object}} item @returns {Promise<object>} */
export async function matchRescoreHandler(item) {
  const { userId } = item.payload ?? {};
  if (typeof userId !== "string") throw new WorkError("invalid_input", "Nothing to match.", { retryable: false });
  return rescoreUser(userId);
}
