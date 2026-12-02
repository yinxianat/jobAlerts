import { parseJsonBody, badRequest, withErrorHandling } from "#lib/http.js";
import { emailField, emailSendLimits, failure } from "#lib/auth/route-helpers.js";
import { requestVerification } from "#lib/auth/accounts.js";

/**
 * POST {email} -> 200 {ok, message, expiresInMinutes, codeLength, purpose:"VERIFY_EMAIL", devLink?, devCode?}.
 * Same body whether or not the address has an account, and whether or not registration is open
 * (decision 8, R2-18). 400 field email · 429.
 */
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send your email address as JSON, like {\"email\":\"you@example.com\"}.", "email");
  const field = emailField(body.data.email);
  if (field.response) return field.response;
  const limited = emailSendLimits("register", request, field.email);
  if (limited) return limited;
  const result = await requestVerification({ email: field.email });
  return result.ok ? Response.json(result.body) : failure(result);
}, { source: "auth" });
