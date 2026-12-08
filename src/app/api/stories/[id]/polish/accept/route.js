import { badRequest, parseJsonBody } from "#lib/http.js";
import { acceptPolish } from "#lib/stories/polish.js";
import { validateAcceptRequest } from "#lib/stories/polish-shared.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/**
 * POST /api/stories/:id/polish/accept {round?, keep:[claim], remove:[claim]} → {story, notRemoved} (SB2-3).
 * 409 polish_unresolved {unresolved} until every claim of the round is kept or removed.
 */
export const POST = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send your choices as a JSON object.");
    const v = validateAcceptRequest(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await acceptPolish(user.id, params.id, v));
  },
  { write: true }
);
