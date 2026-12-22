/**
 * `mall.talk {userId, talkId}` (Skill Mall daily talk, 2026-12-21): priority 2, 200 s, max 1 attempt (a retry would
 * charge twice), dedupe `talk:<talkId>`. Enqueued by the owner's POST /api/mall/talk/[roomId] and by the 06:00 run.
 * An AI failure never fails the item: the talk is marked failed with the error's code. The result holds counts only.
 */
import { WorkError } from "../queue.js";
import { runTalkGeneration } from "../../mall/talk.js";

/** @param {{id:string, payload:object}} item @param {{signal?:AbortSignal, deadlineAt?:number}} [ctx] @returns {Promise<object>} */
export async function mallTalkHandler(item, ctx = {}) {
  const { userId, talkId } = item.payload ?? {};
  if (typeof userId !== "string" || !userId || typeof talkId !== "string" || !talkId) throw new WorkError("invalid_input", "Nothing to write.", { retryable: false });
  return runTalkGeneration({ userId, talkId, itemId: item.id ?? null }, { signal: ctx.signal, deadlineAt: ctx.deadlineAt });
}
