/**
 * Every error code Platform routes can emit, with its HTTP status and the server's message
 * (which names the recovery). Pure, no imports. Merged with Features' codes by
 * `src/lib/errors/codes.js`; the client-copy test iterates the merged registry (decision 14).
 */

export const PLATFORM_CODES = Object.freeze({
  invalid_input: { status: 400, message: "Check the highlighted field and try again." },
  unauthenticated: { status: 401, message: "Your session has ended. Sign in again." },
  forbidden: { status: 403, message: "This page is only for administrators." },
  cross_site_blocked: { status: 403, message: "This request came from another website, so it was blocked. Open CareerPlans directly and try again." },
  not_found: { status: 404, message: "We couldn't find that. It may have been removed. Go back and refresh." },
  rate_limited: { status: 429, message: "You're going a bit fast. Try again in a moment." },
  server_error: { status: 500, message: "Something went wrong on our side. Please try again." },

  registration_closed: { status: 403, message: "Registration is closed. Ask the administrator for an invite." },
  link_expired: { status: 400, message: "This link or code has expired or was replaced by a newer one. Request a new email." },
  link_used: { status: 400, message: "This link or code has already been used. Sign in, or request a new email." },
  link_invalid: { status: 400, message: "This link isn't valid. Copy the whole link from the newest email, or request a new one." },
  code_invalid: { status: 400, message: "That code isn't right. Check the code in the newest email." },
  code_locked: { status: 400, message: "That code was entered wrong too many times, so it no longer works. Request a new email." },
  setup_expired: { status: 401, message: "Your setup link has expired. Request a new verification email to continue." },
  already_set_up: { status: 409, message: "This account is already set up. Sign in instead." },
  username_taken: { status: 409, message: "That username is taken. Pick one of the suggestions or try another." },
  invalid_credentials: { status: 401, message: "That username and password don't match. Try again or reset your password." },
  account_locked: { status: 423, message: "Too many sign-in attempts. Wait a few minutes, or reset your password." },
  account_disabled: { status: 403, message: "This account has been disabled. Contact the administrator." },
  wrong_password: { status: 400, message: "Your current password isn't right. Try again, or sign out and reset it." },
  confirm_required: { status: 400, message: "Type DELETE to confirm." },
  last_admin: { status: 409, message: "You can't remove the last administrator. Promote someone else first." },
  email_taken: { status: 409, message: "An account with this email already exists. Send it a password reset instead." },
  no_pending_invite: { status: 409, message: "This account has no pending invite. It may already be set up." },

  too_many_active_work: { status: 429, message: "You have 10 tasks running. Wait for one to finish, then try again." },
  work_not_cancellable: { status: 409, message: "This task has already finished, so it can't be cancelled." },
  work_not_retryable: { status: 409, message: "Only failed or cancelled tasks can be retried." },
  work_timeout: { status: 504, message: "This took too long, so we stopped it. Try again." },
  work_failed: { status: 500, message: "This task failed. Try again." },
  work_cancelled: { status: 409, message: "This task was cancelled." },
  worker_shutdown: { status: 503, message: "The background worker restarted. Your task will run again shortly." },
  no_handler: { status: 500, message: "This kind of task can't run yet. Tell the administrator." },

  ai_budget_reached: { status: 429, message: "You've used today's AI allowance. It resets at midnight Pacific." },
  ai_busy: { status: 429, message: "Another AI request of yours is still running. Wait for it to finish." },
  ai_unavailable: { status: 503, message: "The AI service isn't available right now. Try again in a few minutes." },
  ai_refused: { status: 422, message: "The AI declined this request. Rephrase it and try again." },
  invalid_output: { status: 502, message: "We couldn't produce a usable result. Try again." },
});

/**
 * Standard error response for a registered code.
 * @param {keyof typeof PLATFORM_CODES} code
 * @param {{message?:string, status?:number, [k:string]:unknown}} [extra] merged into the body
 * @param {HeadersInit} [headers]
 * @returns {Response}
 */
export function codeResponse(code, extra = {}, headers = undefined) {
  const def = PLATFORM_CODES[code] ?? PLATFORM_CODES.server_error;
  const { message, status, ...rest } = extra;
  const body = { error: code, message: message ?? def.message };
  for (const [k, v] of Object.entries(rest)) if (v !== undefined) body[k] = v;
  const h = new Headers(headers);
  if (body.retryAfter !== undefined && !h.has("Retry-After")) h.set("Retry-After", String(body.retryAfter));
  return Response.json(body, { status: status ?? def.status, headers: h });
}
