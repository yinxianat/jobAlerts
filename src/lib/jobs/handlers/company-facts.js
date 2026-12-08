/** `company.facts` handler (F2): payload `{companyId, mode, payerId}`; result: see research/facts.js. */
import { runCompanyFacts } from "../../companies/research/facts.js";

/**
 * @param {object} item WorkItem
 * @param {{signal:AbortSignal, deadlineAt:number, progress:Function}} ctx
 * @returns {Promise<object>} a summary of what was applied or proposed
 */
export async function companyFactsHandler(item, ctx) {
  return runCompanyFacts(item, ctx);
}
