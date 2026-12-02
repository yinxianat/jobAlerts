import { userRoute } from "#lib/catalog/respond.js";
import { dismissFlag } from "#lib/sources/watch.js";

/** POST /api/sources/:id/dismiss-flag → 200 {ok, untilRunLocalDate}; never changes the source (FE-1). */
export const POST = userRoute(async (request, { user, params }) => Response.json({ ok: true, ...(await dismissFlag(user.id, params.id)) }));
