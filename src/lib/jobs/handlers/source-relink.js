/** `source.relink` handler (F3): payload `{sourceId}`; result: see research/relink.js. */
import { runRelink } from "../../companies/research/relink.js";

/**
 * @param {object} item WorkItem
 * @param {{signal:AbortSignal, deadlineAt:number, progress:Function}} ctx
 * @returns {Promise<object>} the relink candidates
 */
export async function sourceRelinkHandler(item, ctx) {
  return runRelink(item, ctx);
}
