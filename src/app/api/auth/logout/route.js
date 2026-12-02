import { withErrorHandling } from "#lib/http.js";
import { getSession } from "#lib/auth/guards.js";
import { clearSessionCookie, revokeSession } from "#lib/auth/sessions.js";

/** POST -> 200 {ok:true}: revokes this device's session (or setup grant) and clears the cookie. Idempotent. */
export const POST = withErrorHandling(async (request) => {
  const found = await getSession(request);
  if (found) await revokeSession(found.session.id);
  return clearSessionCookie(Response.json({ ok: true }));
}, { source: "auth" });
