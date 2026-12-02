import { parseJsonBody, badRequest, clientIp, withErrorHandling } from "#lib/http.js";
import { overLimit, failure, emailField, WINDOW_15_MIN } from "#lib/auth/route-helpers.js";
import { normalizeCode } from "#lib/auth/tokens.js";
import { verifyEmail } from "#lib/auth/accounts.js";
import { setSessionCookie } from "#lib/auth/sessions.js";
import { codeResponse } from "#lib/errors/platform-codes.js";

const PURPOSES = ["VERIFY_EMAIL", "INVITE"];

/**
 * POST {purpose:"VERIFY_EMAIL"|"INVITE", token} | {purpose, email, code}
 * -> 200 {ok:true, next:"/setup-account", needsSetup:true} + setup-grant cookie (30 min).
 * 400 invalid_input field purpose|email|code · link_expired|link_used|link_invalid|code_invalid{attemptsLeft}|code_locked · 429.
 * POST only: link scanners prefetch with GET, which must never consume a token.
 */
export const POST = withErrorHandling(async (request) => {
  const limited = overLimit(`verify:ip:${clientIp(request)}`, 20, WINDOW_15_MIN);
  if (limited) return limited;
  const body = await parseJsonBody(request);
  if (!body.ok) return codeResponse("link_invalid");
  const data = body.data;
  if (!PURPOSES.includes(data.purpose)) return badRequest("This link is missing its purpose. Open the link from the email again.", "purpose");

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
  const result = await verifyEmail({ purpose: data.purpose, data: input, request });
  if (!result.ok) return failure(result);
  const response = Response.json({ ok: true, next: "/setup-account", needsSetup: true });
  return setSessionCookie(response, result.session.token, result.session.expiresAt);
}, { source: "auth" });
