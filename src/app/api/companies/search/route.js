import { badRequest, parseJsonBody } from "#lib/http.js";
import { userRoute } from "#lib/catalog/respond.js";
import { enqueueCompanySearch, parseSearchInput } from "#lib/companies/research/search.js";

/**
 * POST /api/companies/search {name, city?, state?} → 202 {workItemId}; poll GET /api/work/:id.
 * 403 research_unavailable (no AI budget), 429 rate_limited (10/hour) or too_many_active_work.
 */
export const POST = userRoute(async (request, { user }) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Type a company name to search for.", "name");
  const parsed = parseSearchInput(body.data);
  if (!parsed.ok) return badRequest(parsed.message, parsed.field);
  return Response.json(await enqueueCompanySearch(user, parsed.value), { status: 202 });
});
