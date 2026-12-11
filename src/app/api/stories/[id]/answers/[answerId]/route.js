import { badRequest, parseJsonBody } from "#lib/http.js";
import { deleteAnswer, updateAnswer } from "#lib/stories/answers.js";
import { validateAnswer } from "#lib/stories/answers-shared.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** PATCH /api/stories/:id/answers/:answerId {answer} → 200 {answer}. */
export const PATCH = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the answer as a JSON object.");
    const v = validateAnswer(body.data, { partial: true });
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await updateAnswer(user.id, params.id, params.answerId, v.value));
  },
  { write: true }
);

/** DELETE /api/stories/:id/answers/:answerId → 200 {ok:true}. */
export const DELETE = storyRoute(async (request, { user, params }) => privateJson(await deleteAnswer(user.id, params.id, params.answerId)), { write: true });
