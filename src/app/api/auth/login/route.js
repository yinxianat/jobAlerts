import { parseJsonBody, badRequest, clientIp, rateLimited, withErrorHandling } from "#lib/http.js";
import { overLimit, failure, WINDOW_15_MIN } from "#lib/auth/route-helpers.js";
import { login } from "#lib/auth/accounts.js";
import { setSessionCookie } from "#lib/auth/sessions.js";
import { publicUser } from "#lib/auth/guards.js";
import { nextOrDefault } from "#lib/auth/next-path.js";
import { EMAIL_MAX, PASSWORD_MAX } from "#lib/limits.js";

/**
 * POST {identifier, password, next?} -> 200 {ok, user, next} + session cookie.
 * 401 invalid_credentials · 423 account_locked {retryAfter} · 403 account_disabled (only after a correct password) · 429.
 * `next` is validated here; anything unsafe becomes /today (SEC-11). The per-identifier limit
 * lives in `login()`: failures only, after the known-network exemption (R2-17).
 */
export const POST = withErrorHandling(async (request) => {
  const ipLimit = overLimit(`login:ip:${clientIp(request)}`, 10, WINDOW_15_MIN);
  if (ipLimit) return ipLimit;
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Enter your username or email and your password.", "identifier");
  const { identifier, password } = body.data;
  if (typeof identifier !== "string" || !identifier.trim() || identifier.length > EMAIL_MAX) return badRequest("Enter your username or email.", "identifier");
  if (typeof password !== "string" || !password || password.length > PASSWORD_MAX) return badRequest("Enter your password.", "password");
  const result = await login({ identifier, password, request });
  if (!result.ok && result.code === "rate_limited") return rateLimited(result.retryAfter);
  if (!result.ok) return failure(result);
  const response = Response.json({ ok: true, user: publicUser(result.user), next: nextOrDefault(body.data.next) });
  return setSessionCookie(response, result.session.token, result.session.expiresAt);
}, { source: "auth" });
