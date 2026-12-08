import { userRoute } from "#lib/catalog/respond.js";
import { getCompanyDetail } from "#lib/companies/service.js";
import { getCompanyFacts } from "#lib/companies/research/facts.js";

/**
 * GET /api/companies/:id → {company, sources, watch, openings:{count}, facts} (404 unless watched; admins excepted).
 * `facts` (phase 2 F2, Backend-Research): provenance, quotes, actions and the pending proposal.
 */
export const GET = userRoute(async (request, { user, params }) => {
  const detail = await getCompanyDetail(user, params.id);
  return Response.json({ ...detail, facts: await getCompanyFacts(user, params.id) });
});
