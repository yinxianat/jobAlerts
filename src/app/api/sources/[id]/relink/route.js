import { userRoute } from "#lib/catalog/respond.js";
import { enqueueRelink } from "#lib/companies/research/relink.js";

/**
 * POST /api/sources/:id/relink → 202 {workItemId}; poll GET /api/work/:id. Confirm a candidate with
 * POST /api/sources/:id/replace {probeWorkItemId}. 404 unless watched, 409 relink_not_offered,
 * 403 research_unavailable, 429 rate_limited (10/hour).
 */
export const POST = userRoute(async (request, { user, params }) => Response.json(await enqueueRelink(user, params.id), { status: 202 }));
