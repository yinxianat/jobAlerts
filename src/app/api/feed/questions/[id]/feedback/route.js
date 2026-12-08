import { badRequest, parseJsonBody } from "#lib/http.js";
import { feedRoute, privateJson } from "#lib/feed/route.js";
import { putFeedback } from "#lib/feed/service.js";
import { validateFeedback } from "#lib/feed/validate.js";

/** PUT /api/feed/questions/:id/feedback {relevance, reasons?, comment?} → {feedback}. One per question, editable. */
export const PUT = feedRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the feedback as a JSON object.");
    const v = validateFeedback(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await putFeedback(user.id, params.id, v.data));
  },
  { limit: "feedback" }
);
