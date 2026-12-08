import { badRequest, parseJsonBody } from "#lib/http.js";
import { feedRoute, privateJson } from "#lib/feed/route.js";
import { saveQuestion } from "#lib/feed/service.js";
import { validateSave } from "#lib/feed/validate.js";

/**
 * POST /api/feed/questions/:id/save {answer?} → 201 {story, question} for a new story, 200 for the existing one
 * (idempotent, DQ-3). The story holds the user's answer only, never the AI example.
 */
export const POST = feedRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the answer as a JSON object.");
    const v = validateSave(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    const r = await saveQuestion(user.id, params.id, v.answer);
    return privateJson({ story: r.story, question: r.question }, r.created ? 201 : 200);
  },
  { limit: "save" }
);
