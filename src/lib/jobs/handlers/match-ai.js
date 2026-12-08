/**
 * `match.ai {userId, postingIds}` (F6, V1-25 / ENG-P2-14): AI judgment for a user's borderline
 * matches. Priority 7, 120 s, max 3 attempts, dedupe `ai-match:<userId>`. **Never linked to runs**
 * (no MatchLink, no done/terminal hooks): run counts are rule-based. Only `ai_busy` is retried;
 * every other AI problem leaves the rule score standing and the item completes.
 */
import { WorkError } from "../queue.js";
import { AiError } from "../../ai/errors.js";
import { runMatchAi } from "../../matching/ai.js";

/** @param {{id:string, payload:object}} item @param {{signal?:AbortSignal, deadlineAt?:number}} [ctx] @returns {Promise<object>} */
export async function matchAiHandler(item, ctx = {}) {
  const { userId, postingIds = [] } = item.payload ?? {};
  if (typeof userId !== "string" || !Array.isArray(postingIds) || postingIds.some((x) => typeof x !== "string")) {
    throw new WorkError("invalid_input", "Nothing to match.", { retryable: false });
  }
  try {
    return await runMatchAi(userId, { postingIds: postingIds.slice(0, 500), signal: ctx.signal, deadlineAt: ctx.deadlineAt });
  } catch (err) {
    if (err instanceof AiError && err.code === "ai_busy") throw new WorkError("ai_busy", "AI is busy. We'll try again shortly.", { retryable: true });
    throw err;
  }
}
