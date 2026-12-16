/**
 * `mall.avatars {userId, track?}` (Skill Mall sample stories, 2026-12-16): priority 2, 180 s, max 1 attempt (a retry
 * would charge twice), dedupe `avatars:<userId>` (or `avatars:<userId>:ai`). Enqueued only by the owner's POST /api/mall/samples. An AI
 * failure never fails the item: the set is marked failed with the error's code. The result holds counts only.
 */
import { WorkError } from "../queue.js";
import { runAvatarGeneration } from "../../mall/avatars.js";

/** @param {{id:string, payload:object}} item @param {{signal?:AbortSignal, deadlineAt?:number}} [ctx] @returns {Promise<object>} */
export async function mallAvatarsHandler(item, ctx = {}) {
  const { userId, track = "me" } = item.payload ?? {};
  if (typeof userId !== "string" || !userId) throw new WorkError("invalid_input", "Nothing to make.", { retryable: false });
  return runAvatarGeneration({ userId, track }, { signal: ctx.signal, deadlineAt: ctx.deadlineAt });
}
