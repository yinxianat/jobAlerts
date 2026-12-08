import { badRequest, parseJsonBody } from "#lib/http.js";
import { discardPolish, polishStory } from "#lib/stories/polish.js";
import { validatePolishRequest } from "#lib/stories/polish-shared.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/**
 * POST /api/stories/:id/polish {feedback?:{chips:[], text?}} → 200 {session} (SB2-2).
 * Synchronous (orchestrator decision): one draft + the truthfulness judge within 60 s.
 */
export const POST = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the feedback as a JSON object.");
    const v = validatePolishRequest(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await polishStory(user, params.id, v.feedback, { signal: request.signal }));
  },
  { write: true }
);

/** DELETE /api/stories/:id/polish → 200 {ok:true}: discards the open draft session. */
export const DELETE = storyRoute(async (request, { user, params }) => privateJson(await discardPolish(user.id, params.id)), { write: true });
