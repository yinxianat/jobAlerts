import { badRequest, parseJsonBody } from "#lib/http.js";
import { getAvatarSet, makeAvatarSet, validateAvatarsRequest } from "#lib/mall/avatars.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** GET /api/mall/samples → {set:{goal, avatars, createdAt}|null, profileFilled} (Skill Mall sample stories, 2026-12-16). */
export const GET = storyRoute(async (request, { user }) => privateJson(await getAvatarSet(user.id)));

/**
 * POST /api/mall/samples {goal?} → {set}: AI-written fictional people like the user, with their stories and
 * highlighted cards. Replaces the saved set. 5 a day per user, admins exempt.
 */
export const POST = storyRoute(
  async (request, { user }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send your goal as a JSON object.");
    const v = validateAvatarsRequest(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await makeAvatarSet(user, v.value, { signal: request.signal }));
  },
  { write: true }
);
