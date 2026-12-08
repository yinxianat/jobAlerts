/** `company.search` handler (F1): payload `{name, city?, state?}`; result: see research/search.js. */
import { runCompanySearch } from "../../companies/research/search.js";

/**
 * @param {object} item WorkItem
 * @param {{signal:AbortSignal, deadlineAt:number, progress:Function}} ctx
 * @returns {Promise<object>} the search result
 */
export async function companySearchHandler(item, ctx) {
  return runCompanySearch(item, ctx);
}
