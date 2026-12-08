/**
 * `feed.generate {userId, localDate, batch}` (DQ-2): priority 2, 120 s, max 1 attempt (a retry would charge
 * twice), dedupe `feed:<userId>:<localDate>:<batch>`. Enqueued only by an explicit POST from the owner. An AI
 * failure never fails the item: the day gets library questions instead (src/lib/feed/generate.js). The result
 * holds counts only, never question text.
 */
import { WorkError } from "../queue.js";
import { runFeedGeneration } from "../../feed/generate.js";

/** @param {{id:string, payload:object}} item @param {{signal?:AbortSignal, deadlineAt?:number}} [ctx] @returns {Promise<object>} */
export async function feedGenerateHandler(item, ctx = {}) {
  const { userId, localDate, batch } = item.payload ?? {};
  if (typeof userId !== "string" || typeof localDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(localDate) || !Number.isInteger(batch) || batch < 0) {
    throw new WorkError("invalid_input", "Nothing to generate.", { retryable: false });
  }
  return runFeedGeneration({ userId, localDate, batch }, { signal: ctx.signal, deadlineAt: ctx.deadlineAt });
}
