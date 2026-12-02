import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { revokeInvite } from "#lib/admin/users.js";
import { failure } from "#lib/auth/route-helpers.js";

/** POST -> 200 {ok:true, devLink?, devCode?}. Revoke pending invites. 409 no_pending_invite. 404. */
export const POST = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const result = await revokeInvite({ userId: String(id), actorId: auth.user.id });
  return result.ok ? Response.json(result) : failure(result);
}, { source: "admin" });
