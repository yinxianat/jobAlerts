import prisma from "#lib/db.js";
import { parseJsonBody, badRequest, requireString, withErrorHandling } from "#lib/http.js";
import { requireUser, publicUser } from "#lib/auth/guards.js";
import { clampSessionDays, clearSessionCookie, readSessionToken, setSessionCookie } from "#lib/auth/sessions.js";
import { deleteUserAccount } from "#lib/admin/users.js";
import { codeResponse } from "#lib/errors/platform-codes.js";
import { confirmCurrentPassword } from "#lib/auth/accounts.js";
import { overLimit, WINDOW_15_MIN } from "#lib/auth/route-helpers.js";
import { DISPLAY_NAME_MAX, SESSION_DAYS_MAX, SESSION_DAYS_MIN, STALE_DAYS_MAX, STALE_DAYS_MIN } from "#lib/limits.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * PATCH {displayName?, sessionDays?(1..365), applyToCurrent?:true, staleDays?(1..90), showLanguageFeedback?, onboarded?:true} -> {user}.
 * `onboarded:true` sets onboardedAt once; later calls keep the first timestamp (FE-3).
 * sessionDays applies to new sign-ins; applyToCurrent re-issues this device's expiry as now + sessionDays.
 */
export const PATCH = withErrorHandling(async (request) => {
  const auth = await requireUser(request);
  if (auth.response) return auth.response;
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send the settings to change as a JSON object.");
  const d = body.data;
  const data = {};
  if (d.displayName !== undefined) {
    if (d.displayName === null || d.displayName === "") data.displayName = null;
    else {
      const name = requireString(d.displayName, { maxLength: DISPLAY_NAME_MAX });
      if (name === null) return badRequest(`Use 1 to ${DISPLAY_NAME_MAX} characters for your name.`, "displayName");
      data.displayName = name;
    }
  }
  if (d.sessionDays !== undefined) {
    if (!Number.isInteger(d.sessionDays) || d.sessionDays < SESSION_DAYS_MIN || d.sessionDays > SESSION_DAYS_MAX) {
      return badRequest(`Choose between ${SESSION_DAYS_MIN} and ${SESSION_DAYS_MAX} days.`, "sessionDays");
    }
    data.sessionDays = d.sessionDays;
  }
  if (d.staleDays !== undefined) {
    if (!Number.isInteger(d.staleDays) || d.staleDays < STALE_DAYS_MIN || d.staleDays > STALE_DAYS_MAX) {
      return badRequest(`Choose between ${STALE_DAYS_MIN} and ${STALE_DAYS_MAX} days.`, "staleDays");
    }
    data.staleDays = d.staleDays;
  }
  if (d.showLanguageFeedback !== undefined) {
    if (typeof d.showLanguageFeedback !== "boolean") return badRequest("Choose on or off.", "showLanguageFeedback");
    data.showLanguageFeedback = d.showLanguageFeedback;
  }
  if (d.onboarded !== undefined) {
    if (d.onboarded !== true) return badRequest("Onboarding can only be marked done.", "onboarded");
    if (!auth.user.onboardedAt) data.onboardedAt = new Date();
  }
  if (d.applyToCurrent !== undefined && typeof d.applyToCurrent !== "boolean") return badRequest("Choose yes or no.", "applyToCurrent");

  const user = Object.keys(data).length ? await prisma.user.update({ where: { id: auth.user.id }, data }) : auth.user;
  const response = Response.json({ user: publicUser(user) });
  if (d.applyToCurrent === true) {
    const expiresAt = new Date(Date.now() + clampSessionDays(user.sessionDays) * DAY_MS);
    await prisma.session.update({ where: { id: auth.session.id }, data: { expiresAt } });
    setSessionCookie(response, readSessionToken(request), expiresAt);
  }
  return response;
}, { source: "api" });

/**
 * DELETE {confirm:"DELETE", password} -> 200 {ok:true}; per-user data cascades, shared data is
 * untouched. Re-authenticates with the password (R2-22, SEC-R1-9), rate-limited with password
 * changes; a wrong password counts toward the account lockout (R3-6). 400 confirm_required · 400 invalid_input field password · 400 wrong_password field password · 409 last_admin · 429.
 */
export const DELETE = withErrorHandling(async (request) => {
  const auth = await requireUser(request);
  if (auth.response) return auth.response;
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Type DELETE to confirm.", "confirm");
  if (body.data.confirm !== "DELETE") return codeResponse("confirm_required", { field: "confirm" });
  const { password } = body.data;
  if (typeof password !== "string" || !password) return badRequest("Enter your password to delete your account.", "password");
  const limited = overLimit(`password-change:${auth.user.id}`, 10, WINDOW_15_MIN);
  if (limited) return limited;
  // A wrong password counts toward the lockout; 5 per 15 min per user → 429 (R3-6, SEC-R2-4).
  const confirmed = await confirmCurrentPassword(auth.user, password);
  if (!confirmed.ok && confirmed.code === "rate_limited") return codeResponse("rate_limited", { retryAfter: confirmed.retryAfter });
  if (!confirmed.ok) return codeResponse("wrong_password", { field: "password", message: "That password isn't right. Try again." });
  const result = await deleteUserAccount({ userId: auth.user.id });
  if (!result.ok) return codeResponse(result.code);
  return clearSessionCookie(Response.json({ ok: true }));
}, { source: "api" });
