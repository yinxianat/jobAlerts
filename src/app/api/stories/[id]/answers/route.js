import { badRequest, parseJsonBody } from "#lib/http.js";
import { createAnswer, listAnswers } from "#lib/stories/answers.js";
import { validateAnswer } from "#lib/stories/answers-shared.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** GET /api/stories/:id/answers → 200 {answers, pending} (coach Q&A, 2026-12-10). */
export const GET = storyRoute(async (request, { user, params }) => privateJson(await listAnswers(user.id, params.id)));

/** POST /api/stories/:id/answers {question, answer, originalAnswer?} → 201 {answer, pending}. */
export const POST = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the answer as a JSON object.");
    const v = validateAnswer(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await createAnswer(user.id, params.id, v.value), 201);
  },
  { write: true }
);
