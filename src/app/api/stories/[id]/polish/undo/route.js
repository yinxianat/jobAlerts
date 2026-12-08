import { undoPolish } from "#lib/stories/polish.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** POST /api/stories/:id/polish/undo → {story}: restores the STAR fields from before the last saved polish (SB2-3). */
export const POST = storyRoute(async (request, { user, params }) => privateJson(await undoPolish(user.id, params.id)), { write: true });
