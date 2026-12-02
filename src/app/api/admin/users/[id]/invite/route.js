import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { resendInvite } from "#lib/auth/accounts.js";
import { failure } from "#lib/auth/route-helpers.js";

/** POST -> 200 {ok:true, devLink?, devCode?}. Resend the invite (new 7-day link; earlier ones stop working). 409 no_pending_invite when already set up. 404. */
export const POST = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const result = await resendInvite({ userId: String(id), actorId: auth.user.id });
  return result.ok ? Response.json(result) : failure(result);
}, { source: "admin" });
