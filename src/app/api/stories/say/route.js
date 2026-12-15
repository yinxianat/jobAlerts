import { badRequest, parseJsonBody } from "#lib/http.js";
import { sayIt } from "#lib/practice/service.js";
import { validateSayRequest } from "#lib/practice/shared.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** POST /api/stories/say {text, helpLang} → 200 {options}: "How do I say…?" (fast tier). Nothing is saved. */
export const POST = storyRoute(
  async (request, { user }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the phrase as a JSON object.");
    const v = validateSayRequest(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await sayIt(user, v.value, { signal: request.signal }));
  },
  { write: true }
);
