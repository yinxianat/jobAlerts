import { userRoute } from "#lib/catalog/respond.js";
import { getToday } from "#lib/tracking/today.js";

/** GET /api/today → the ENG-11 shape (todayRun.state and allSourcesOk computed here). Never writes. */
export const GET = userRoute(async (request, { user }) => Response.json(await getToday(user)));
