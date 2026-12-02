import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { adminSendReset } from "#lib/auth/accounts.js";
import { failure } from "#lib/auth/route-helpers.js";

/** POST -> 200 {ok:true, devLink?, devCode?}. Send a password reset email. 409 when the account is not set up yet. 404. */
export const POST = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const result = await adminSendReset({ userId: String(id), actorId: auth.user.id });
  return result.ok ? Response.json(result) : failure(result);
}, { source: "admin" });
