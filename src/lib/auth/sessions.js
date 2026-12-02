/**
 * Opaque database sessions (decision 5, Brief v1 changes 9 and 15). The cookie holds 32 random
 * bytes; the database holds only HMAC-SHA256(SESSION_SECRET, token), so a database leak
 * yields no usable cookie. Sessions are revocable, listable per device and have a fixed expiry.
 */
import { createHmac, randomBytes } from "node:crypto";
import prisma from "../db.js";
import { getSessionSecret, isProduction } from "../env.js";
import { clientIp } from "../http.js";
import { SESSION_DAYS_DEFAULT, SESSION_DAYS_MAX, SESSION_DAYS_MIN } from "../limits.js";

export const DEV_COOKIE = "cp_session";
/** `__Host-` forbids Domain and requires Secure + Path=/, which stops cookie tossing (SEC-12). */
export const PROD_COOKIE = "__Host-cp_session";
export const SETUP_GRANT_MINUTES = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** @returns {string} the session cookie name for this environment */
export function sessionCookieName() {
  return isProduction() ? PROD_COOKIE : DEV_COOKIE;
}

/**
 * @param {string} token
 * @returns {string} hex digest stored in Session.tokenHash
 */
export function hashSessionToken(token) {
  return createHmac("sha256", getSessionSecret()).update(token).digest("hex");
}

/**
 * @param {unknown} days
 * @returns {number} integer in 1..365 (default 90)
 */
export function clampSessionDays(days) {
  const n = Number(days);
  if (!Number.isInteger(n)) return SESSION_DAYS_DEFAULT;
  return Math.min(SESSION_DAYS_MAX, Math.max(SESSION_DAYS_MIN, n));
}

export const LOCAL_DEVICE_HINT = "this device (local)";

function expandIpv6(ip) {
  const [head, tail = null] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail === null ? [] : tail ? tail.split(":") : [];
  if (tail === null && left.length !== 8) return null;
  const groups = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return groups.length === 8 && groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g)) ? groups.map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")) : null;
}

/**
 * Coarse network hint for the device list (BE-2): IPv4 → first three octets + ".x";
 * IPv6 → first three hextets + "::/48"; loopback → "this device (local)".
 * @param {string} ip
 * @returns {string|null}
 */
export function ipHintFor(ip) {
  if (!ip || ip === "unknown") return null;
  const v4 = ip.replace(/^::ffff:/i, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) return v4.startsWith("127.") ? LOCAL_DEVICE_HINT : `${v4.split(".").slice(0, 3).join(".")}.x`;
  const groups = ip.includes(":") ? expandIpv6(ip.split("%")[0]) : null;
  if (!groups) return null;
  if (groups.slice(0, 7).every((g) => g === "0") && groups[7] === "1") return LOCAL_DEVICE_HINT;
  return `${groups.slice(0, 3).join(":")}::/48`;
}

/**
 * Human label for a user agent ("Chrome on macOS"). Approximate by design.
 * @param {string|null|undefined} ua
 * @returns {string}
 */
export function userAgentLabel(ua) {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || "Unknown device";
}

/**
 * Create a session. A "setup" grant lasts 30 minutes; a full session lasts the user's
 * sessionDays (looked up when `days` is not given).
 * @param {string} userId
 * @param {{scope?:"full"|"setup", days?:number, request?:Request, tx?:object}} [options]
 * @returns {Promise<{token:string, expiresAt:Date, sessionId:string}>}
 */
export async function createSession(userId, { scope = "full", days, request, tx } = {}) {
  const db = tx ?? prisma;
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  let expiresAt;
  if (scope === "setup") {
    expiresAt = new Date(now + SETUP_GRANT_MINUTES * 60_000);
  } else {
    let lifetime = days;
    if (lifetime === undefined) {
      const user = await db.user.findUnique({ where: { id: userId }, select: { sessionDays: true } });
      lifetime = user?.sessionDays;
    }
    expiresAt = new Date(now + clampSessionDays(lifetime) * DAY_MS);
  }
  const ua = request?.headers?.get("user-agent") ?? null;
  const session = await db.session.create({
    data: {
      userId,
      tokenHash: hashSessionToken(token),
      scope,
      expiresAt,
      userAgent: ua ? ua.slice(0, 200) : null,
      ipHint: request ? ipHintFor(clientIp(request)) : null,
    },
    select: { id: true },
  });
  return { token, expiresAt, sessionId: session.id };
}

function cookieAttributes(maxAge) {
  return `Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${isProduction() ? "; Secure" : ""}`;
}

/**
 * Attach the session cookie with Max-Age = the session's remaining life.
 * @param {Response} response
 * @param {string} token
 * @param {Date} expiresAt
 * @returns {Response}
 */
export function setSessionCookie(response, token, expiresAt) {
  const maxAge = Math.max(1, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
  response.headers.append("Set-Cookie", `${sessionCookieName()}=${token}; ${cookieAttributes(maxAge)}`);
  return response;
}

/**
 * Expire the session cookie.
 * @param {Response} response
 * @returns {Response}
 */
export function clearSessionCookie(response) {
  response.headers.append("Set-Cookie", `${sessionCookieName()}=; ${cookieAttributes(0)}`);
  return response;
}

/**
 * @param {Request} request
 * @returns {string|null} the raw session token from the cookie
 */
export function readSessionToken(request) {
  const header = request?.headers?.get("cookie");
  if (!header) return null;
  const name = sessionCookieName();
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim() || null;
  }
  return null;
}

/**
 * @param {string} sessionId
 * @param {{tx?:object}} [options]
 * @returns {Promise<void>}
 */
export async function revokeSession(sessionId, { tx } = {}) {
  await (tx ?? prisma).session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
}

/**
 * Revoke every live session of a user, optionally keeping one.
 * @param {string} userId
 * @param {{exceptSessionId?:string, tx?:object}} [options]
 * @returns {Promise<number>} how many were revoked
 */
export async function revokeAllSessions(userId, { exceptSessionId, tx } = {}) {
  const where = { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) };
  const { count } = await (tx ?? prisma).session.updateMany({ where, data: { revokedAt: new Date() } });
  return count;
}

/**
 * Active full sessions for the device list (newest activity first).
 * @param {string} userId
 * @param {{currentSessionId?:string}} [options]
 * @returns {Promise<Array<{id:string, userAgentLabel:string, ipHint:string|null, createdAt:string, lastSeenAt:string, expiresAt:string, current:boolean}>>}
 */
export async function listSessions(userId, { currentSessionId } = {}) {
  const rows = await prisma.session.findMany({
    where: { userId, scope: "full", revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: "desc" },
    take: 100,
  });
  return rows.map((s) => ({
    id: s.id,
    userAgentLabel: userAgentLabel(s.userAgent),
    ipHint: s.ipHint,
    createdAt: s.createdAt.toISOString(),
    lastSeenAt: s.lastSeenAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
    current: s.id === currentSessionId,
  }));
}
