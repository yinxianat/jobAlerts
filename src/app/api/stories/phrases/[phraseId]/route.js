import { deletePhrase } from "#lib/practice/service.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** DELETE /api/stories/phrases/:phraseId → 200 {ok:true}. */
export const DELETE = storyRoute(async (request, { user, params }) => privateJson(await deletePhrase(user.id, params.phraseId)), { write: true });
