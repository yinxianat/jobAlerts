import { badRequest, parseJsonBody } from "#lib/http.js";
import { rephraseAnswer } from "#lib/stories/answers.js";
import { validateRephrase } from "#lib/stories/answers-shared.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/**
 * POST /api/stories/:id/answers/rephrase {question, answer} → 200 {text, why, newClaims}.
 * Nothing is saved: the user reviews (and can edit) the rephrase, then saves it with POST …/answers.
 */
export const POST = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the answer as a JSON object.");
    const v = validateRephrase(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await rephraseAnswer(user, params.id, v.value, { signal: request.signal }));
  },
  { write: true }
);
