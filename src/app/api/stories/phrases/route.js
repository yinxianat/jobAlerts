import { badRequest, parseJsonBody } from "#lib/http.js";
import { listPhrases, savePhrase } from "#lib/practice/service.js";
import { validatePhrase } from "#lib/practice/shared.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** GET /api/stories/phrases → 200 {phrases, due, total} ("My phrases", English practice). */
export const GET = storyRoute(async (request, { user }) => privateJson(await listPhrases(user.id)));

/** POST /api/stories/phrases {en, help, note?, storyId?} → 201 {phrase, created:true}, or 200 when already saved. */
export const POST = storyRoute(
  async (request, { user }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the phrase as a JSON object.");
    const v = validatePhrase(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    const res = await savePhrase(user, v.value);
    return privateJson(res, res.created ? 201 : 200);
  },
  { write: true }
);
