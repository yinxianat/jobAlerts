import { cardDetail } from "#lib/mall/service.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** GET /api/mall/cards/:key → {stories, level, inCart, totalStories, sample} (Skill Mall v1, 2026-12-16). */
export const GET = storyRoute(async (request, { user, params }) => privateJson(await cardDetail(user.id, params.key)));
