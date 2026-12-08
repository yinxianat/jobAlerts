import { badRequest, parseJsonBody } from "#lib/http.js";
import { deleteStory, getStory, updateStory } from "#lib/stories/service.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";
import { validateStoryPatch } from "#lib/stories/validate.js";

/** GET /api/stories/:id → {story}. Another user's id is 404. */
export const GET = storyRoute(async (request, { user, params }) => privateJson(await getStory(user.id, params.id)));

/** PATCH /api/stories/:id {any SB-2 field} → {story}. */
export const PATCH = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the changes as a JSON object.");
    const v = validateStoryPatch(body.data, { allowEmptyText: true }); // the service requires a question for ""
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await updateStory(user.id, params.id, v.changes));
  },
  { write: true }
);

/** DELETE /api/stories/:id → 200 {ok:true}. */
export const DELETE = storyRoute(async (request, { user, params }) => privateJson(await deleteStory(user.id, params.id)), { write: true });
