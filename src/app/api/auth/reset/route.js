import { parseJsonBody, badRequest, clientIp, withErrorHandling } from "#lib/http.js";
import { overLimit, failure, emailField, WINDOW_15_MIN } from "#lib/auth/route-helpers.js";
import { normalizeCode } from "#lib/auth/tokens.js";
import { resetPassword } from "#lib/auth/accounts.js";
import { setSessionCookie } from "#lib/auth/sessions.js";
import { publicUser } from "#lib/auth/guards.js";
import { codeResponse } from "#lib/errors/platform-codes.js";

/**
 * POST {token, password} | {email, code, password} (purpose RESET_PASSWORD only; a body
 * `purpose` other than RESET_PASSWORD is refused) -> 200 {ok, user, next:"/today"} + full session;
 * every other session revoked and the lockout cleared.
 * 400 field password|email|code|purpose · link_* / code_* errors · 429.
 */
export const POST = withErrorHandling(async (request) => {
  const limited = overLimit(`reset:ip:${clientIp(request)}`, 20, WINDOW_15_MIN);
  if (limited) return limited;
  const body = await parseJsonBody(request);
  if (!body.ok) return codeResponse("link_invalid");
  const data = body.data;
  if (data.purpose !== undefined && data.purpose !== "RESET_PASSWORD") return badRequest("This page only resets passwords. Open the link from your reset email.", "purpose");
  let input;
  if (data.token !== undefined) {
    input = { token: data.token };
  } else {
    const field = emailField(data.email);
    if (field.response) return field.response;
    const code = normalizeCode(data.code);
    if (!code) return badRequest("Enter the 6-digit code from the email (numbers only).", "code");
    input = { email: field.email, code };
  }
  const result = await resetPassword({ data: input, password: data.password, request });
  if (!result.ok) return failure(result);
  const response = Response.json({ ok: true, user: publicUser(result.user), next: "/today" });
  return setSessionCookie(response, result.session.token, result.session.expiresAt);
}, { source: "auth" });
