import { userRoute } from "#lib/catalog/respond.js";
import { getCompanyDetail } from "#lib/companies/service.js";

/** GET /api/companies/:id → {company, sources, watch, openings:{count}} (404 unless watched; admins excepted). */
export const GET = userRoute(async (request, { user, params }) => Response.json(await getCompanyDetail(user, params.id)));
