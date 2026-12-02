import { withErrorHandling } from "#lib/http.js";
import { requireUser } from "#lib/auth/guards.js";
import { revokeAllSessions } from "#lib/auth/sessions.js";

/** POST -> 200 {ok:true, revoked}: signs out every other device. 401 without a session. */
export const POST = withErrorHandling(async (request) => {
  const auth = await requireUser(request);
  if (auth.response) return auth.response;
  const revoked = await revokeAllSessions(auth.user.id, { exceptSessionId: auth.session.id });
  return Response.json({ ok: true, revoked });
}, { source: "auth" });
