import { parseJsonBody, badRequest, withErrorHandling } from "#lib/http.js";
import { emailField, emailSendLimits, failure } from "#lib/auth/route-helpers.js";
import { requestVerification, requestPasswordReset, resendInviteByEmail } from "#lib/auth/accounts.js";

/**
 * POST {email, purpose:"VERIFY_EMAIL"|"RESET_PASSWORD"|"INVITE"} -> same body as register/forgot.
 * INVITE re-issues a pending invite (newest-only); otherwise the same generic 200 (FE-6).
 * 400 field email|purpose · 429.
 */
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send your email address as JSON.", "email");
  const { purpose } = body.data;
  if (!["VERIFY_EMAIL", "RESET_PASSWORD", "INVITE"].includes(purpose)) return badRequest("Choose what to resend: VERIFY_EMAIL, RESET_PASSWORD or INVITE.", "purpose");
  const field = emailField(body.data.email);
  if (field.response) return field.response;
  const limited = emailSendLimits(purpose === "RESET_PASSWORD" ? "forgot" : "register", request, field.email);
  if (limited) return limited;
  const result = purpose === "RESET_PASSWORD" ? await requestPasswordReset({ email: field.email })
    : purpose === "INVITE" ? await resendInviteByEmail({ email: field.email })
      : await requestVerification({ email: field.email });
  return result.ok ? Response.json(result.body) : failure(result);
}, { source: "auth" });
