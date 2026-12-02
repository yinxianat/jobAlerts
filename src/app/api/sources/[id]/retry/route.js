import { userRoute } from "#lib/catalog/respond.js";
import { retrySource } from "#lib/sources/watch.js";

/** POST /api/sources/:id/retry → 202 {checkRunId}; 1 per source per 15 min, counted against Check now. */
export const POST = userRoute(async (request, { user, params }) => Response.json(await retrySource(user, params.id), { status: 202 }));
