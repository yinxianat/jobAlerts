import { mallOverview } from "#lib/mall/service.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** GET /api/mall → {progress:{[card]:{stories, level}}, cart:[card], collected, total} (Skill Mall v1, 2026-12-16). */
export const GET = storyRoute(async (request, { user }) => privateJson(await mallOverview(user.id)));
