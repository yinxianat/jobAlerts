import { badRequest, parseJsonBody } from "#lib/http.js";
import { saveProgress } from "#lib/practice/service.js";
import { PRACTICE_WRITE_LIMIT, validateProgress } from "#lib/practice/shared.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** PUT /api/stories/:id/practice/progress {step, score, generation} → 200 {progress}, 409 practice_changed: keeps each step's best score. */
export const PUT = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the score as a JSON object.");
    const v = validateProgress(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await saveProgress(user.id, params.id, v.value));
  },
  { write: true, limit: PRACTICE_WRITE_LIMIT, limitName: "practice" }
);
