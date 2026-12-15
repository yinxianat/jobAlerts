import { badRequest, parseJsonBody } from "#lib/http.js";
import { reviewPhrase } from "#lib/practice/service.js";
import { PRACTICE_WRITE_LIMIT, validateReview } from "#lib/practice/shared.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** POST /api/stories/phrases/:phraseId/review {quality} → 200 {phrase}: SM-2 update. */
export const POST = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the rating as a JSON object.");
    const v = validateReview(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await reviewPhrase(user.id, params.phraseId, v.value));
  },
  { write: true, limit: PRACTICE_WRITE_LIMIT, limitName: "practice" }
);
