import { parseJsonBody, badRequest, withErrorHandling } from "#lib/http.js";
import { emailField, emailSendLimits } from "#lib/auth/route-helpers.js";
import { requestPasswordReset } from "#lib/auth/accounts.js";

/** POST {email} -> 200 {ok, message, expiresInMinutes, codeLength, purpose:"RESET_PASSWORD", devLink?, devCode?}, the same body always. */
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send your email address as JSON.", "email");
  const field = emailField(body.data.email);
  if (field.response) return field.response;
  const limited = emailSendLimits("forgot", request, field.email);
  if (limited) return limited;
  const result = await requestPasswordReset({ email: field.email });
  return Response.json(result.body);
}, { source: "auth" });
