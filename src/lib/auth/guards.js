/**
 * Route guards (contract: TEAM-BRIEF "Module contracts"). One query loads the session and
 * its user; a revoked or expired session, a deleted or disabled user all mean "no session"
 * and the cookie is cleared (AHA rule 11). 401 = who are you, 403 = not you (AHA §D1).
 */
import prisma from "../db.js";
import { jsonError } from "../http.js";
import { logger } from "../logger.js";
import { clearSessionCookie, hashSessionToken, readSessionToken } from "./sessions.js";

const LAST_SEEN_EVERY_MS = 10 * 60 * 1000;

/**
 * @param {Request} request
 * @returns {Promise<{session:object, user:object}|null>} null if revoked, expired, user missing or disabled
 */
export async function getSession(request) {
  const token = readSessionToken(request);
  if (!token) return null;
  let tokenHash;
  try {
    tokenHash = hashSessionToken(token);
  } catch {
    logger.critical("auth", "SESSION_SECRET is unusable; every session is rejected");
    return null;
  }
  const session = await prisma.session.findUnique({ where: { tokenHash }, include: { user: true } });
  if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) return null;
  if (!session.user || session.user.status !== "ACTIVE") return null;
  if (Date.now() - session.lastSeenAt.getTime() > LAST_SEEN_EVERY_MS) {
    // Bookkeeping, not awaited (decision 5, AHA rule 6).
    prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  }
  const { user, ...rest } = session;
  return { session: rest, user };
}

/** @returns {Response} 401 unauthenticated with the cookie cleared */
export function unauthenticated() {
  return clearSessionCookie(jsonError(401, "unauthenticated", "Your session has ended. Sign in again."));
}

/**
 * Guard for signed-in routes. A setup grant is not a session here: 401 without clearing
 * the cookie, so the user can still finish setting up their account.
 * @param {Request} request
 * @returns {Promise<{user:object, session:object}|{response:Response}>}
 */
export async function requireUser(request) {
  const found = await getSession(request);
  if (!found) return { response: unauthenticated() };
  if (found.session.scope !== "full") {
    return { response: jsonError(401, "unauthenticated", "Finish setting up your account first.") };
  }
  return found;
}

/**
 * Guard for the three setup routes (Brief v1 change 10): only a setup grant for a user
 * that has no password yet.
 * @param {Request} request
 * @returns {Promise<{user:object, session:object}|{response:Response}>}
 */
export async function requireSetupGrant(request) {
  const found = await getSession(request);
  if (!found || found.session.scope !== "setup") {
    return { response: jsonError(401, "setup_expired", "Your setup link has expired. Request a new verification email to continue.") };
  }
  if (found.user.passwordHash) {
    return { response: jsonError(409, "already_set_up", "This account is already set up. Sign in instead.") };
  }
  return found;
}

/**
 * Guard for admin routes: 401 without a session, 403 for non-admins.
 * @param {Request} request
 * @returns {Promise<{user:object, session:object}|{response:Response}>}
 */
export async function requireAdmin(request) {
  const auth = await requireUser(request);
  if (auth.response) return auth;
  if (auth.user.role !== "ADMIN") return { response: jsonError(403, "forbidden", "This page is only for administrators.") };
  return auth;
}

/**
 * Public view of a user for API responses.
 * @param {object} user
 * @returns {{id:string, email:string, username:string|null, displayName:string|null, role:string, sessionDays:number, staleDays:number, showLanguageFeedback:boolean, onboardedAt:string|null, isAdmin:boolean}}
 */
export function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    username: user.username ?? null,
    displayName: user.displayName ?? null,
    role: user.role,
    sessionDays: user.sessionDays,
    staleDays: user.staleDays,
    showLanguageFeedback: user.showLanguageFeedback,
    onboardedAt: user.onboardedAt ? new Date(user.onboardedAt).toISOString() : null,
    isAdmin: user.role === "ADMIN",
  };
}
