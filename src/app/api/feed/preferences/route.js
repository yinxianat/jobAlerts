import { badRequest, parseJsonBody } from "#lib/http.js";
import { feedRoute, privateJson } from "#lib/feed/route.js";
import { getPreferences, putPreferences } from "#lib/feed/service.js";
import { validatePreferences } from "#lib/feed/validate.js";

export const dynamic = "force-dynamic";

/** GET /api/feed/preferences → {preferences, saved} (defaults pre-filled from the profile when not saved yet). */
export const GET = feedRoute(async (request, { user }) => privateJson(await getPreferences(user.id)));

/** PUT /api/feed/preferences {kinds, themes, techStack, level, industries, roles, perDay, guidance, paused} → {preferences, saved}. */
export const PUT = feedRoute(
  async (request, { user }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the settings as a JSON object.");
    const v = validatePreferences(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await putPreferences(user.id, v.data));
  },
  { limit: "preferences" }
);
