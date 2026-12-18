/**
 * `mall.prep {userId, prepId}` (Skill Mall job prep, 2026-12-18): priority 2, 300 s, max 1 attempt (a retry would
 * charge twice), dedupe `prep:<prepId>`. Enqueued only by the owner's POST /api/mall/prep(/[id]). An AI failure
 * never fails the item: the prep is marked failed with the error's code. The result holds counts only.
 */
import { WorkError } from "../queue.js";
import { runPrepGeneration } from "../../mall/prep.js";

/** @param {{id:string, payload:object}} item @param {{signal?:AbortSignal, deadlineAt?:number}} [ctx] @returns {Promise<object>} */
export async function mallPrepHandler(item, ctx = {}) {
  const { userId, prepId } = item.payload ?? {};
  if (typeof userId !== "string" || !userId || typeof prepId !== "string" || !prepId) throw new WorkError("invalid_input", "Nothing to make.", { retryable: false });
  return runPrepGeneration({ userId, prepId }, { signal: ctx.signal, deadlineAt: ctx.deadlineAt });
}
