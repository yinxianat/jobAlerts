import { userRoute } from "#lib/catalog/respond.js";
import { requestFactsResearch } from "#lib/companies/research/facts.js";

/**
 * POST /api/companies/:id/facts/recheck → 202 {workItemId, mode:"research"|"recheck"}.
 * "research" when the company was never researched (no 24 h limit); otherwise "recheck" (once per 24 h
 * per company). 404 unless watched (admins excepted), 403 research_unavailable, 429 facts_recheck_too_soon,
 * 409 check_in_progress (someone else's facts research is running).
 */
export const POST = userRoute(async (request, { user, params }) => Response.json(await requestFactsResearch(user, params.id), { status: 202 }));
