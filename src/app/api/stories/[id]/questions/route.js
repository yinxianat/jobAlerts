import { badRequest, parseJsonBody } from "#lib/http.js";
import { askQuestions, skipQuestion } from "#lib/stories/answers.js";
import { ANSWER_LIMITS } from "#lib/stories/answers-shared.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** POST /api/stories/:id/questions → 200 {pending, added}: the coach asks up to 3 more follow-up questions. */
export const POST = storyRoute(async (request, { user, params }) => privateJson(await askQuestions(user, params.id, { signal: request.signal })), { write: true });

/** DELETE /api/stories/:id/questions {question} → 200 {pending}: skip one pending question. */
export const DELETE = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    const q = body.ok ? body.data?.question : undefined;
    if (typeof q !== "string" || !q.trim() || q.length > ANSWER_LIMITS.question) return badRequest("Choose a question to skip.", "question");
    return privateJson(await skipQuestion(user.id, params.id, q));
  },
  { write: true }
);
