import { userRoute } from "#lib/catalog/respond.js";
import { getCheckRun } from "#lib/tracking/today.js";

/** GET /api/check-runs/:id → {status, sourcesTotal, sourcesDone, sourcesOk, sourcesFailed, newPostings, rolesFound, matching, myNewMatches, …}. */
export const GET = userRoute(async (request, { user, params }) => Response.json(await getCheckRun(user, params.id)));
