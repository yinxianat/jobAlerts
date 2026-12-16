import { makeSample } from "#lib/mall/service.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/**
 * POST /api/mall/cards/:key/sample → {sample}: a new AI sample answer for the card, made from the user's own
 * stories (replaces the saved one). 20 a day per user, admins exempt.
 */
export const POST = storyRoute(async (request, { user, params }) => privateJson(await makeSample(user, params.key, { signal: request.signal })), { write: true });
