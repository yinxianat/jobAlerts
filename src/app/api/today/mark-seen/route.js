import { badRequest, parseJsonBody } from "#lib/http.js";
import { userRoute } from "#lib/catalog/respond.js";
import { markSeen } from "#lib/tracking/service.js";

/** POST /api/today/mark-seen {matchIds?} → 200 {updated} (all NEW → SEEN when omitted). */
export const POST = userRoute(async (request, { user }) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send {} or {matchIds:[…]}.");
  const ids = body.data.matchIds;
  if (ids !== undefined && (!Array.isArray(ids) || ids.length > 500 || ids.some((x) => typeof x !== "string" || x.length > 64))) {
    return badRequest("matchIds must be a list of up to 500 ids.", "matchIds");
  }
  return Response.json({ ok: true, ...(await markSeen(user.id, ids)) });
});
