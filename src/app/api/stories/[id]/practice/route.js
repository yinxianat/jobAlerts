import { badRequest, parseJsonBody } from "#lib/http.js";
import { deletePractice, getPractice, makeEnglish } from "#lib/practice/service.js";
import { validateEnglishRequest } from "#lib/practice/shared.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** GET /api/stories/:id/practice → 200 {story, practice|null} (English practice, owner request 2026-12-15). */
export const GET = storyRoute(async (request, { user, params }) => privateJson(await getPractice(user.id, params.id)));

/**
 * POST /api/stories/:id/practice {source, helpLang} → 200 {practice}. Makes the English version (strong tier,
 * synchronous, ≤ 60 s). The story's own fields are never changed.
 */
export const POST = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send your story as a JSON object.");
    const v = validateEnglishRequest(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await makeEnglish(user, params.id, v.value, { signal: request.signal }));
  },
  { write: true }
);

/** DELETE /api/stories/:id/practice → 200 {ok:true}: removes the English version only. */
export const DELETE = storyRoute(async (request, { user, params }) => privateJson(await deletePractice(user.id, params.id)), { write: true });
