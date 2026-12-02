import { parseJsonBody, badRequest, withErrorHandling } from "#lib/http.js";
import { requireSetupGrant, publicUser } from "#lib/auth/guards.js";
import { setupAccount, setupAccountInfo } from "#lib/auth/accounts.js";
import { setSessionCookie } from "#lib/auth/sessions.js";
import { failure } from "#lib/auth/route-helpers.js";

export const dynamic = "force-dynamic";

/** GET -> {email, suggestedUsername|null, expiresAt}. Setup grant only (Brief v1 change 10). */
export const GET = withErrorHandling(async (request) => {
  const grant = await requireSetupGrant(request);
  if (grant.response) return grant.response;
  return Response.json(setupAccountInfo(grant), { headers: { "Cache-Control": "no-store" } });
}, { source: "auth" });

/**
 * POST {username, password} -> 200 {ok, user} + full session (every earlier session revoked).
 * 400 field username|password · 409 username_taken {suggestions} · 409 already_set_up · 401 setup_expired.
 */
export const POST = withErrorHandling(async (request) => {
  const grant = await requireSetupGrant(request);
  if (grant.response) return grant.response;
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send your username and password as JSON.", "username");
  const result = await setupAccount({ user: grant.user, username: body.data.username, password: body.data.password, request });
  if (!result.ok) return failure(result);
  const response = Response.json({ ok: true, user: publicUser(result.user) });
  return setSessionCookie(response, result.session.token, result.session.expiresAt);
}, { source: "auth" });
