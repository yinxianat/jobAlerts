/**
 * Account flows behind the /api/auth/* routes (plan §7, decisions 5–10, Brief v1 changes 8–15).
 * Routes stay thin: they parse, rate-limit and call these. Every function returns
 * `{ok:true, ...}` or `{ok:false, code, ...extra}`; the route turns failures into the
 * standard error shape with `codeResponse`.
 *
 * Enumeration safety (decision 8): register, resend and forgot behave identically from the
 * outside whether or not the address has an account. Email is never awaited (Leeway rule 56).
 */
import prisma from "../db.js";
import { canonicalEmail } from "../email-check.js";
import { getAdminEmails, devEmailLinksEnabled } from "../env.js";
import { clientIp } from "../http.js";
import { logger } from "../logger.js";
import { alertEvent } from "../alerts.js";
import { maskEmail } from "../redact.js";
import { CODE_LENGTH } from "../limits.js";
import { createEmailToken, consumeEmailToken, resetDecoyAttempts, TOKEN_TTL_MINUTES } from "./tokens.js";
import { isRateLimited, recordRateLimitHit } from "../rate-limit.js";
import { createSession, revokeAllSessions, ipHintFor } from "./sessions.js";
import { hashPassword, verifyPassword, checkPasswordPolicy, getDummyHash } from "./passwords.js";
import { validateUsername, suggestUsernames, usernameFromEmail } from "./usernames.js";
import { verifyEmailTemplate, resetTemplate, alreadyHaveAccountTemplate, inviteTemplate, sendAccountEmail, tokenLink } from "./emails.js";

export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_BASE_MS = 15 * 60 * 1000;
export const LOCKOUT_MAX_MS = 4 * 60 * 60 * 1000;

/** Thrown inside a token transaction to roll it back with an error code. */
export class FlowError extends Error {
  /** @param {string} code @param {object} [extra] */
  constructor(code, extra = {}) {
    super(code);
    this.code = code;
    this.extra = extra;
  }
}

/** @returns {Promise<boolean>} AppSetting.registrationOpen, read per request (decision 10) */
export async function isRegistrationOpen() {
  const row = await prisma.appSetting.findUnique({ where: { id: "app" } });
  return row ? row.registrationOpen : true;
}

/**
 * Whether the exact address a token was sent to is in ADMIN_EMAILS (R2-19, SEC-R1-3). Both
 * sides are only trimmed and lowercased, never canonicalised, so `owner+x@corp.com` never
 * matches `owner@corp.com`.
 * @param {string} sentTo the consumed token's address
 * @returns {boolean}
 */
export function isBootstrapAdmin(sentTo) {
  const addr = String(sentTo).trim().toLowerCase();
  return getAdminEmails().map((e) => e.trim().toLowerCase()).includes(addr);
}

/** Per-identifier login failure bucket (R2-17): 20 failures per hour. */
export const LOGIN_ID_FAILURES = Object.freeze({ maxRequests: 20, windowMs: 60 * 60 * 1000 });

const typed = (email) => String(email).trim().toLowerCase();

function sentBody(purpose, issued) {
  const minutes = TOKEN_TTL_MINUTES[purpose];
  const body = {
    ok: true,
    message: `Check your inbox for a link and a ${CODE_LENGTH}-digit code. It usually arrives within a minute and works for ${minutes} minutes. If you don't see it, check your spam or promotions folder.`,
    expiresInMinutes: minutes,
    codeLength: CODE_LENGTH,
    purpose,
  };
  if (issued && devEmailLinksEnabled()) {
    body.devLink = tokenLink(purpose, issued.token);
    body.devCode = issued.code;
  }
  return body;
}

async function wasInvited(userId) {
  const invite = await prisma.emailToken.findFirst({ where: { userId, purpose: "INVITE" }, select: { id: true } });
  return Boolean(invite);
}

/**
 * Register or resend a verification email (Brief v1 change 9). An address whose account
 * already has a password gets the "you already have an account" email and no token.
 * When registration is closed (R2-18, SEC-R1-2) everyone gets the same generic 200: an
 * invited address that isn't set up gets its invite re-sent; anyone else gets nothing.
 * @param {{email:string}} input validated, lowercased email
 * @returns {Promise<{ok:true, body:object}>}
 */
export async function requestVerification({ email }) {
  const canonical = canonicalEmail(email);
  resetDecoyAttempts("VERIFY_EMAIL", email);
  let user = await prisma.user.findUnique({ where: { canonicalEmail: canonical } });

  if (!(await isRegistrationOpen())) {
    if (user && !user.passwordHash && user.status === "ACTIVE" && (await wasInvited(user.id))) {
      const issued = await createEmailToken({ email: user.email, userId: user.id, purpose: "INVITE" });
      sendAccountEmail(user.email, inviteTemplate(issued), "invite");
    }
    return { ok: true, body: sentBody("VERIFY_EMAIL", null) };
  }

  if (user?.passwordHash) {
    if (user.status === "ACTIVE") sendAccountEmail(user.email, alreadyHaveAccountTemplate(), "existing");
    return { ok: true, body: sentBody("VERIFY_EMAIL", null) };
  }
  if (!user) {
    try {
      // Self-registered accounts start with an AI budget of $0 (Brief v1 change 32).
      user = await prisma.user.create({ data: { email, canonicalEmail: canonical, selfRegistered: true, aiDailyBudgetCents: 0 } });
    } catch (err) {
      if (err?.code !== "P2002") throw err;
      user = await prisma.user.findUnique({ where: { canonicalEmail: canonical } });
      if (!user) throw err;
    }
  }
  if (user.status !== "ACTIVE") return { ok: true, body: sentBody("VERIFY_EMAIL", null) };
  // The token is stored against, and mailed to, the address typed now (R2-19).
  const issued = await createEmailToken({ email, userId: user.id, purpose: "VERIFY_EMAIL" });
  sendAccountEmail(email, verifyEmailTemplate(issued), "verify");
  return { ok: true, body: sentBody("VERIFY_EMAIL", issued) };
}

/**
 * Resend an invite (FE-6, BE-1): only for an address that was invited (an INVITE EmailToken
 * exists for its canonical email, live or not) and has no password yet. Re-issues the INVITE
 * token (the newest-only rule consumes the old one). Any other address, including a
 * self-registered one that was never invited, gets the same generic response and nothing is sent.
 * @param {{email:string}} input
 * @returns {Promise<{ok:true, body:object}>}
 */
export async function resendInviteByEmail({ email }) {
  const user = await prisma.user.findUnique({ where: { canonicalEmail: canonicalEmail(email) } });
  resetDecoyAttempts("INVITE", email);
  let issued = null;
  if (user && !user.passwordHash && user.status === "ACTIVE" && (await wasInvited(user.id))) {
    issued = await createEmailToken({ email: user.email, userId: user.id, purpose: "INVITE" });
    sendAccountEmail(user.email, inviteTemplate(issued), "invite");
  }
  return { ok: true, body: sentBody("INVITE", issued) };
}

/**
 * Forgot password. A token is created only for an active account with a password; the
 * response is the same either way.
 * @param {{email:string}} input
 * @returns {Promise<{ok:true, body:object}>}
 */
export async function requestPasswordReset({ email }) {
  const user = await prisma.user.findUnique({ where: { canonicalEmail: canonicalEmail(email) } });
  resetDecoyAttempts("RESET_PASSWORD", email);
  let issued = null;
  if (user?.passwordHash && user.status === "ACTIVE") {
    issued = await createEmailToken({ email, userId: user.id, purpose: "RESET_PASSWORD" });
    sendAccountEmail(email, resetTemplate(issued), "reset");
  }
  return { ok: true, body: sentBody("RESET_PASSWORD", issued) };
}

function tokenInput(purpose, data) {
  if (data.token !== undefined) return { purpose, token: data.token };
  return { purpose, email: typeof data.email === "string" ? typed(data.email) : data.email, code: data.code };
}

function failureFrom(result) {
  return { ok: false, code: result.error, ...(result.attemptsLeft !== undefined ? { attemptsLeft: result.attemptsLeft } : {}) };
}

/**
 * Redeem a VERIFY_EMAIL or INVITE token: mark the email verified, promote a bootstrap admin,
 * and issue a 30-minute setup grant. Only for accounts without a password (SEC-3).
 * @param {{purpose:"VERIFY_EMAIL"|"INVITE", data:{token?:string, email?:string, code?:string}, request:Request}} input
 * @returns {Promise<{ok:true, session:{token:string, expiresAt:Date}, user:object, promoted:boolean}|{ok:false, code:string, attemptsLeft?:number}>}
 */
export async function verifyEmail({ purpose, data, request }) {
  try {
    const result = await consumeEmailToken(tokenInput(purpose, data), {
      apply: async (record, tx) => {
        const user = record.userId ? await tx.user.findUnique({ where: { id: record.userId } }) : null;
        if (!user || user.passwordHash || user.status !== "ACTIVE" || user.canonicalEmail !== canonicalEmail(record.email)) throw new FlowError("link_invalid");
        // The exact address this token was sent to, only while consuming VERIFY_EMAIL/INVITE (R2-19).
        const promote = isBootstrapAdmin(record.email) && user.role !== "ADMIN";
        const updated = await tx.user.update({
          where: { id: user.id },
          // The address just proven becomes the account's mail address.
          // A self-registered account starts at an AI budget of $0 (Brief v1 change 32). Promoted to admin, it
          // drops that starting override and uses the admin default (fix 2026-12-10: the owner's own account was stuck at $0).
          data: {
            email: record.email,
            emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
            ...(promote ? { role: "ADMIN", ...(user.selfRegistered && user.aiDailyBudgetCents === 0 ? { aiDailyBudgetCents: null } : {}) } : {}),
          },
        });
        if (promote) {
          await tx.adminAudit.create({ data: { actorId: null, action: "user.role", targetType: "User", targetId: user.id, detailJson: { to: "ADMIN", via: "ADMIN_EMAILS" } } });
        }
        const session = await createSession(user.id, { scope: "setup", request, tx });
        return { user: updated, session, promoted: promote };
      },
    });
    if (!result.ok) return failureFrom(result);
    return { ok: true, ...result.result };
  } catch (err) {
    if (err instanceof FlowError) return { ok: false, code: err.code, ...err.extra };
    throw err;
  }
}

/**
 * Choose a username and password (Brief v1 change 9). The conditional update makes a
 * second setup impossible; every session of the user, the grant included, is revoked and
 * a fresh full session is issued.
 * @param {{user:object, username:unknown, password:unknown, request:Request}} input
 * @returns {Promise<{ok:true, user:object, session:{token:string, expiresAt:Date}}|{ok:false, code:string, field?:string, message?:string, suggestions?:string[]}>}
 */
export async function setupAccount({ user, username, password, request }) {
  const name = validateUsername(username);
  if (!name.ok) return { ok: false, code: "invalid_input", field: "username", message: name.message };
  const policy = checkPasswordPolicy(password, { username: name.username, email: user.email });
  if (!policy.ok) return { ok: false, code: "invalid_input", field: "password", message: policy.message };
  const passwordHash = await hashPassword(password);
  try {
    const out = await prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id: user.id, passwordHash: null }, data: { username: name.username, passwordHash, lastLoginAt: new Date() } });
      if (count !== 1) throw new FlowError("already_set_up");
      await revokeAllSessions(user.id, { tx });
      const session = await createSession(user.id, { request, tx });
      return { session, user: await tx.user.findUnique({ where: { id: user.id } }) };
    });
    if (user.selfRegistered) alertEvent("New user signup", { email: maskEmail(user.email) }).catch(() => {});
    return { ok: true, ...out };
  } catch (err) {
    if (err instanceof FlowError) return { ok: false, code: err.code };
    if (err?.code === "P2002") return { ok: false, code: "username_taken", field: "username", suggestions: await suggestUsernames(name.username) };
    throw err;
  }
}

/**
 * Data for GET /api/auth/setup-account.
 * @param {{user:object, session:object}} grant
 * @returns {{email:string, suggestedUsername:string|null, expiresAt:string}}
 */
export function setupAccountInfo({ user, session }) {
  return { email: user.email, suggestedUsername: usernameFromEmail(user.email), expiresAt: session.expiresAt.toISOString() };
}

// Failure counts for identifiers with no account, so 423 appears for them exactly as for
// real accounts (SEC-5). Bounded like the rate limiter (AHA rule 10).
const MAX_UNKNOWN = 20_000;
const unknownFailures = new Map();

/**
 * @param {number} failedLogins count after the latest failure
 * @returns {number} lock duration in ms: 15 min, doubling per further 5 failures, max 4 h
 */
export function lockDurationMs(failedLogins) {
  const step = Math.floor(failedLogins / LOCKOUT_THRESHOLD) - 1;
  return Math.min(LOCKOUT_MAX_MS, LOCKOUT_BASE_MS * 2 ** Math.max(0, step));
}

function lockedResponse(until) {
  const retryAfter = Math.max(1, Math.ceil((until - Date.now()) / 1000));
  const minutes = Math.ceil(retryAfter / 60);
  return { ok: false, code: "account_locked", retryAfter, message: `Too many sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or reset your password.` };
}

function unknownState(key) {
  const entry = unknownFailures.get(key) ?? { failed: 0, lockedUntil: 0 };
  unknownFailures.delete(key);
  if (unknownFailures.size >= MAX_UNKNOWN) unknownFailures.delete(unknownFailures.keys().next().value);
  unknownFailures.set(key, entry);
  return entry;
}

async function isKnownDevice(userId, request) {
  const hint = ipHintFor(clientIp(request));
  if (!hint) return false;
  const seen = await prisma.session.findFirst({ where: { userId, scope: "full", ipHint: hint }, select: { id: true } });
  return Boolean(seen);
}

/**
 * Normalised login identifier: a canonical email, or a lowercased username.
 * @param {string} identifier
 * @returns {string}
 */
export function normalizeIdentifier(identifier) {
  const id = String(identifier).trim().toLowerCase();
  return id.includes("@") ? canonicalEmail(id) : id;
}

/**
 * Sign in with a username or email and a password (plan §7.3, SEC-5). A locked account
 * still accepts attempts from a network it signed in from before, so an attacker can't
 * lock the owner out. `account_disabled` is returned only after a correct password.
 * The per-identifier bucket (R2-17, SEC-R1-1) counts failures only, is checked after the
 * known-network exemption, and so never blocks a correct password from a known network.
 * @param {{identifier:string, password:string, request:Request}} input
 * @returns {Promise<{ok:true, user:object, session:{token:string, expiresAt:Date}}|{ok:false, code:string, retryAfter?:number, message?:string}>}
 */
export async function login({ identifier, password, request }) {
  const key = normalizeIdentifier(identifier);
  const user = await prisma.user.findUnique({ where: key.includes("@") ? { canonicalEmail: key } : { username: key } });
  const known = user?.passwordHash ? await isKnownDevice(user.id, request) : false;
  const bucket = `login:id:${key}`;
  if (!known) {
    const full = isRateLimited(bucket, LOGIN_ID_FAILURES);
    if (full) return { ok: false, code: "rate_limited", retryAfter: full.retryAfter };
  }
  const result = await attemptLogin({ key, user, known, password, request });
  if (!result.ok && result.code === "invalid_credentials") recordRateLimitHit(bucket, LOGIN_ID_FAILURES);
  return result;
}

async function attemptLogin({ key, user, known, password, request }) {
  if (!user || !user.passwordHash) {
    const state = unknownState(key);
    if (state.lockedUntil > Date.now()) return lockedResponse(state.lockedUntil);
    await verifyPassword(password, await getDummyHash());
    state.failed += 1;
    if (state.failed % LOCKOUT_THRESHOLD === 0) state.lockedUntil = Date.now() + lockDurationMs(state.failed);
    return { ok: false, code: "invalid_credentials" };
  }

  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now() && !known) {
    return lockedResponse(user.lockedUntil.getTime());
  }

  if (!(await verifyPassword(password, user.passwordHash))) {
    const failed = user.failedLogins + 1;
    const lock = failed % LOCKOUT_THRESHOLD === 0 ? new Date(Date.now() + lockDurationMs(failed)) : undefined;
    await prisma.user.update({ where: { id: user.id }, data: { failedLogins: failed, ...(lock ? { lockedUntil: lock } : {}) } });
    if (lock) logger.warn("auth", "Account locked after repeated failed sign-ins", { userId: user.id });
    return { ok: false, code: "invalid_credentials" };
  }

  if (user.status !== "ACTIVE") return { ok: false, code: "account_disabled" };
  const updated = await prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
  const session = await createSession(user.id, { days: user.sessionDays, request });
  return { ok: true, user: updated, session };
}

/**
 * Reset a password with a RESET_PASSWORD token or code. Clears the lockout, revokes every
 * session and issues a fresh one, all in the token's claim transaction.
 * @param {{data:{token?:string, email?:string, code?:string}, password:unknown, request:Request}} input
 * @returns {Promise<{ok:true, user:object, session:{token:string, expiresAt:Date}}|{ok:false, code:string, field?:string, message?:string, attemptsLeft?:number}>}
 */
export async function resetPassword({ data, password, request }) {
  if (typeof password !== "string") return { ok: false, code: "invalid_input", field: "password", message: "Enter a new password." };
  try {
    const result = await consumeEmailToken(tokenInput("RESET_PASSWORD", data), {
      apply: async (record, tx) => {
        const user = record.userId ? await tx.user.findUnique({ where: { id: record.userId } }) : null;
        if (!user || !user.passwordHash || user.status !== "ACTIVE") throw new FlowError("link_invalid");
        const policy = checkPasswordPolicy(password, { username: user.username, email: user.email });
        if (!policy.ok) throw new FlowError("invalid_input", { field: "password", message: policy.message });
        const updated = await tx.user.update({
          where: { id: user.id },
          data: { passwordHash: await hashPassword(password), failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
        });
        await revokeAllSessions(user.id, { tx });
        const session = await createSession(user.id, { days: user.sessionDays, request, tx });
        return { user: updated, session };
      },
    });
    if (!result.ok) return failureFrom(result);
    return { ok: true, ...result.result };
  } catch (err) {
    if (err instanceof FlowError) return { ok: false, code: err.code, ...err.extra };
    throw err;
  }
}

/**
 * Change password while signed in; every other session is revoked.
 * @param {{user:object, session:object, current:unknown, next:unknown}} input
 * @returns {Promise<{ok:true}|{ok:false, code:string, field?:string, message?:string}>}
 */
export async function changePassword({ user, session, current, next }) {
  const confirmed = await confirmCurrentPassword(user, current);
  if (!confirmed.ok) return { ...confirmed, ...(confirmed.code === "wrong_password" ? { field: "current" } : {}) };
  const policy = checkPasswordPolicy(next, { username: user.username, email: user.email });
  if (!policy.ok) return { ok: false, code: "invalid_input", field: "next", message: policy.message };
  const passwordHash = await hashPassword(next);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash, failedLogins: 0, lockedUntil: null } });
    await revokeAllSessions(user.id, { exceptSessionId: session.id, tx });
  });
  return { ok: true };
}

/** Wrong current passwords per user on the signed-in password checks (R3-6, SEC-R2-4). */
export const PASSWORD_CONFIRM_FAILURES = Object.freeze({ maxRequests: LOCKOUT_THRESHOLD, windowMs: 15 * 60 * 1000 });

/**
 * Check the signed-in user's current password (change password, delete account). A wrong one
 * counts like a failed sign-in: it adds to `failedLogins` and locks the account at every
 * LOCKOUT_THRESHOLD, so a stolen session can't be used to guess the password (R3-6, SEC-R2-4).
 * After PASSWORD_CONFIRM_FAILURES wrong passwords in 15 minutes, every check answers 429.
 * @param {{id:string, passwordHash:string|null, failedLogins?:number}} user the session's user
 * @param {unknown} password
 * @returns {Promise<{ok:true}|{ok:false, code:"wrong_password"}|{ok:false, code:"rate_limited", retryAfter:number}>}
 */
export async function confirmCurrentPassword(user, password) {
  const bucket = `password-confirm:${user.id}`;
  const full = isRateLimited(bucket, PASSWORD_CONFIRM_FAILURES);
  if (full) return { ok: false, code: "rate_limited", retryAfter: full.retryAfter };
  if (typeof password === "string" && password && user.passwordHash && (await verifyPassword(password, user.passwordHash))) return { ok: true };
  recordRateLimitHit(bucket, PASSWORD_CONFIRM_FAILURES);
  // Read-modify-write in SQL, so parallel guesses each count.
  const rows = await prisma.$queryRaw`UPDATE "User" SET "failedLogins" = "failedLogins" + 1 WHERE "id" = ${user.id} RETURNING "failedLogins"`;
  const failed = Number(rows[0]?.failedLogins ?? 0);
  if (failed > 0 && failed % LOCKOUT_THRESHOLD === 0) {
    await prisma.user.update({ where: { id: user.id }, data: { lockedUntil: new Date(Date.now() + lockDurationMs(failed)) } });
    logger.warn("auth", "Account locked after repeated wrong passwords from a signed-in session", { userId: user.id });
  }
  return { ok: false, code: "wrong_password" };
}

/**
 * Admin-created account (plan §7.2): an unverified user plus a 7-day INVITE token.
 * @param {{email:string, username?:string|null, role?:"USER"|"ADMIN", actorId:string}} input
 * @returns {Promise<{ok:true, user:object, devLink?:string, devCode?:string}|{ok:false, code:string, field?:string, message?:string}>}
 */
export async function createInvitedUser({ email, username = null, role = "USER", actorId }) {
  const canonical = canonicalEmail(email);
  const address = typed(email);
  let name = null;
  if (username) {
    const v = validateUsername(username);
    if (!v.ok) return { ok: false, code: "invalid_input", field: "username", message: v.message };
    name = v.username;
  }
  try {
    const { user, issued } = await prisma.$transaction(async (tx) => {
      // Username stays null until setup (setup requires passwordHash IS NULL); a preferred one is kept in the audit.
      const created = await tx.user.create({ data: { email: address, canonicalEmail: canonical, role, selfRegistered: false, createdById: actorId } });
      const token = await createEmailToken({ email: address, userId: created.id, purpose: "INVITE", tx });
      await tx.adminAudit.create({ data: { actorId, action: "user.create", targetType: "User", targetId: created.id, detailJson: { role, preferredUsername: name } } });
      return { user: created, issued: token };
    });
    sendAccountEmail(user.email, inviteTemplate(issued), "invite");
    return { ok: true, user, ...(devEmailLinksEnabled() ? { devLink: tokenLink("INVITE", issued.token), devCode: issued.code } : {}) };
  } catch (err) {
    if (err?.code === "P2002") return { ok: false, code: "email_taken", field: "email" };
    throw err;
  }
}

/**
 * Resend an invite to an account that hasn't been set up.
 * @param {{userId:string, actorId:string}} input
 * @returns {Promise<{ok:true, devLink?:string, devCode?:string}|{ok:false, code:string}>}
 */
export async function resendInvite({ userId, actorId }) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, code: "not_found" };
  if (user.passwordHash) return { ok: false, code: "no_pending_invite" };
  const issued = await createEmailToken({ email: user.email, userId: user.id, purpose: "INVITE" });
  await prisma.adminAudit.create({ data: { actorId, action: "user.invite", targetType: "User", targetId: user.id } });
  sendAccountEmail(user.email, inviteTemplate(issued), "invite");
  return { ok: true, ...(devEmailLinksEnabled() ? { devLink: tokenLink("INVITE", issued.token), devCode: issued.code } : {}) };
}

/**
 * Admin: send a password reset email for an account.
 * @param {{userId:string, actorId:string}} input
 * @returns {Promise<{ok:true, devLink?:string, devCode?:string}|{ok:false, code:string}>}
 */
export async function adminSendReset({ userId, actorId }) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, code: "not_found" };
  if (!user.passwordHash) return { ok: false, code: "no_pending_invite", message: "This account isn't set up yet. Resend the invite instead." };
  const issued = await createEmailToken({ email: user.email, userId: user.id, purpose: "RESET_PASSWORD" });
  await prisma.adminAudit.create({ data: { actorId, action: "user.reset", targetType: "User", targetId: user.id } });
  sendAccountEmail(user.email, resetTemplate(issued), "reset");
  return { ok: true, ...(devEmailLinksEnabled() ? { devLink: tokenLink("RESET_PASSWORD", issued.token), devCode: issued.code } : {}) };
}
