import { badRequest, parseJsonBody } from "#lib/http.js";
import { rephraseStory } from "#lib/stories/rephrase.js";
import { validateRephraseRequest } from "#lib/stories/rephrase-shared.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/**
 * POST /api/stories/:id/rephrase {text, style?} → 200 {rephrase:{title, draft, wordings, newClaims}}
 * (simple story view, 2026-12-16). Saves nothing; the user saves the title and final version with PATCH.
 */
export const POST = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send your story as a JSON object.");
    const v = validateRephraseRequest(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await rephraseStory(user, params.id, v.value, { signal: request.signal }));
  },
  { write: true }
);
