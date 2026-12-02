import { parseJsonBody, badRequest, withErrorHandling } from "#lib/http.js";
import { requireUser } from "#lib/auth/guards.js";
import { changePassword } from "#lib/auth/accounts.js";
import { overLimit, failure, WINDOW_15_MIN } from "#lib/auth/route-helpers.js";

/** POST {current, next} -> 200 {ok:true}; every other session is revoked. 400 wrong_password (field current; counts toward the lockout, R3-6) · 400 field next · 429. */
export const POST = withErrorHandling(async (request) => {
  const auth = await requireUser(request);
  if (auth.response) return auth.response;
  const limited = overLimit(`password-change:${auth.user.id}`, 10, WINDOW_15_MIN);
  if (limited) return limited;
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Enter your current and new password.", "current");
  const result = await changePassword({ user: auth.user, session: auth.session, current: body.data.current, next: body.data.next });
  return result.ok ? Response.json({ ok: true }) : failure(result);
}, { source: "auth" });
