/**
 * One-time email tokens: a link token and a 6-digit code (decision 7, Brief v1 changes 8 and 11).
 * Token-flow pattern adapted from AhaReading src/lib/auth.js on 2026-11-27.
 *
 * - The link token is 32 random bytes (base64url). Only HMAC(EMAIL_TOKEN_SECRET, purpose + ":" + token)
 *   is stored, so a token minted for one purpose can never be redeemed as another (Leeway rule 5).
 * - Creating a token for (email, purpose) consumes every earlier live one: only the newest works.
 * - The code path loads that one live token and spends an attempt atomically BEFORE comparing,
 *   so parallel guesses can't exceed MAX_CODE_ATTEMPTS (SEC-4). Code attempts per email are also
 *   capped per 24 h across tokens, counted in the database.
 * - A wrong code answers identically whether or not a live token exists (R2-18, SEC-R1-2): with
 *   no live token, an in-memory decoy counter per (purpose, email) counts down from 5 exactly
 *   like a real token, and is reset by the same requests that would mint a real one. A decoy
 *   24 h total per email (10) is never reset by those requests, like the real one (R3-2).
 * - `email` on a token is the address it was sent to, as typed and lowercased (R2-19).
 * - Consumption is atomic and last: `consumeEmailToken` runs the caller's `apply` inside the same
 *   transaction as the claim, so a failure anywhere leaves the token usable (Leeway rule 6).
 */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import prisma from "../db.js";
import { getEmailTokenSecret } from "../env.js";
import { CODE_LENGTH } from "../limits.js";

export const PURPOSES = Object.freeze(["VERIFY_EMAIL", "INVITE", "RESET_PASSWORD"]);
export const TOKEN_TTL_MINUTES = Object.freeze({ VERIFY_EMAIL: 30, RESET_PASSWORD: 30, INVITE: 7 * 24 * 60 });
export const MAX_CODE_ATTEMPTS = 5;
export const MAX_CODE_ATTEMPTS_PER_DAY = 10;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const CODE_PATTERN = /^\d{6}$/;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

// Decoy attempt counters for code entry with no live token (R2-18). Bounded (AHA rule 10).
// `decoys` models one token per (purpose, email) and is reset when a real one would be minted.
// `decoyDays` models the real path's 24 h total per email across tokens and purposes
// (MAX_CODE_ATTEMPTS_PER_DAY); nothing resets it but time (R3-2, SEC-R2-1).
const DECOY_MAX_KEYS = 20_000;
const DECOY_TTL_MS = 24 * 60 * 60 * 1000;
const decoys = new Map();
const decoyDays = new Map();

function touch(map, key, fresh) {
  const now = Date.now();
  let entry = map.get(key);
  if (!entry || entry.expiresAt <= now) entry = fresh(now);
  map.delete(key);
  if (map.size >= DECOY_MAX_KEYS) map.delete(map.keys().next().value);
  map.set(key, entry);
  return entry;
}

function decoyAttempt(purpose, email) {
  const day = touch(decoyDays, email, (now) => ({ attempts: [], expiresAt: now + DECOY_TTL_MS }));
  const since = Date.now() - DECOY_TTL_MS;
  day.attempts = day.attempts.filter((t) => t > since);
  if (day.attempts.length >= MAX_CODE_ATTEMPTS_PER_DAY) return { ok: false, error: "code_locked" };
  const entry = touch(decoys, `${purpose}:${email}`, (now) => ({ attempts: 0, expiresAt: now + DECOY_TTL_MS }));
  if (entry.attempts >= MAX_CODE_ATTEMPTS) return { ok: false, error: "code_locked" };
  entry.attempts += 1;
  day.attempts.push(Date.now());
  day.expiresAt = Date.now() + DECOY_TTL_MS;
  return { ok: false, error: "code_invalid", attemptsLeft: MAX_CODE_ATTEMPTS - entry.attempts };
}

/**
 * Reset the decoy counter for (purpose, email). Called by every request that would mint a
 * fresh token for a real account, so the decoy behaves like a new token too (R2-18). The 24 h
 * total per email is kept, as the real path's is (R3-2).
 * @param {string} purpose
 * @param {string} email the typed, lowercased address
 */
export function resetDecoyAttempts(purpose, email) {
  decoys.delete(`${purpose}:${String(email).trim().toLowerCase()}`);
}

/** Test seam: forget every decoy counter. */
export function _resetDecoys() {
  decoys.clear();
  decoyDays.clear();
}

/** Thrown inside the claim transaction when another request consumed the token first. */
class AlreadyConsumed extends Error {}

/**
 * @param {string} purpose
 * @param {string} token
 * @returns {string} hex HMAC stored in EmailToken.tokenHash
 */
export function hashToken(purpose, token) {
  return createHmac("sha256", getEmailTokenSecret()).update(`${purpose}:${token}`).digest("hex");
}

function hashCode(purpose, tokenHash, code) {
  return createHmac("sha256", getEmailTokenSecret()).update(`code:${purpose}:${tokenHash}:${code}`).digest("hex");
}

function sameHex(a, b) {
  const left = Buffer.from(String(a), "hex");
  const right = Buffer.from(String(b), "hex");
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

/**
 * Strip the spaces and dashes people type into a code.
 * @param {unknown} raw
 * @returns {string|null} 6 digits, or null when malformed
 */
export function normalizeCode(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const digits = String(raw).replace(/[\s-]/g, "");
  return CODE_PATTERN.test(digits) ? digits : null;
}

/**
 * @param {unknown} purpose
 * @returns {boolean}
 */
export function isPurpose(purpose) {
  return typeof purpose === "string" && PURPOSES.includes(purpose);
}

/**
 * Mint a link token and code. Consumes every earlier live token for (email, purpose) in the
 * same transaction and purges rows expired more than 7 days ago.
 * @param {{email:string, userId?:string|null, purpose:string, tx?:object}} input email is the typed address the mail goes to
 * @returns {Promise<{token:string, code:string, expiresAt:Date}>}
 */
export async function createEmailToken({ email, userId = null, purpose, tx }) {
  if (!isPurpose(purpose)) throw new Error("createEmailToken: unknown purpose");
  const token = randomBytes(32).toString("base64url");
  const code = String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, "0");
  const tokenHash = hashToken(purpose, token);
  email = String(email).trim().toLowerCase();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + TOKEN_TTL_MINUTES[purpose] * 60_000);
  const run = async (db) => {
    await db.emailToken.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - RETENTION_MS) } } });
    // Only the newest token per address, and per account, is live (a Gmail variant is the same account).
    await db.emailToken.updateMany({ where: { purpose, consumedAt: null, OR: [{ email }, ...(userId ? [{ userId }] : [])] }, data: { consumedAt: now } });
    await db.emailToken.create({ data: { email, userId, purpose, tokenHash, codeHash: hashCode(purpose, tokenHash, code), expiresAt } });
  };
  if (tx) await run(tx);
  else await prisma.$transaction(run);
  return { token, code, expiresAt };
}

/**
 * Validate a token or code without consuming it. The code path spends one attempt first.
 * @param {{purpose:string, token?:unknown, email?:string, code?:string}} input email typed and lowercased; code normalised
 * @returns {Promise<{ok:true, record:object}|{ok:false, error:"link_expired"|"link_used"|"link_invalid"|"code_invalid"|"code_locked", attemptsLeft?:number}>}
 */
async function checkEmailToken({ purpose, token, email, code }) {
  if (!isPurpose(purpose)) return { ok: false, error: "link_invalid" };
  const now = Date.now();

  if (token !== undefined) {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return { ok: false, error: "link_invalid" };
    const record = await prisma.emailToken.findUnique({ where: { tokenHash: hashToken(purpose, token) } });
    if (!record || record.purpose !== purpose) return { ok: false, error: "link_invalid" };
    if (record.consumedAt) return { ok: false, error: "link_used" };
    if (record.expiresAt.getTime() <= now) return { ok: false, error: "link_expired" };
    return { ok: true, record };
  }

  if (typeof email !== "string" || typeof code !== "string" || !CODE_PATTERN.test(code)) return { ok: false, error: "code_invalid", attemptsLeft: 0 };
  const record = await prisma.emailToken.findFirst({ where: { email, purpose, consumedAt: null }, orderBy: { createdAt: "desc" } });
  // No live token (unknown address, or expired): answer exactly as a real token would (R2-18).
  if (!record || !record.codeHash || record.expiresAt.getTime() <= now) return decoyAttempt(purpose, email);

  const dayAttempts = await prisma.emailToken.aggregate({
    where: { email, createdAt: { gte: new Date(now - 24 * 60 * 60 * 1000) } },
    _sum: { attempts: true },
  });
  if ((dayAttempts?._sum?.attempts ?? 0) >= MAX_CODE_ATTEMPTS_PER_DAY) return { ok: false, error: "code_locked" };

  // Spend the attempt before comparing, so a wrong guess always counts (SEC-4).
  const spent = await prisma.emailToken.updateMany({
    where: { id: record.id, consumedAt: null, attempts: { lt: MAX_CODE_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (spent.count !== 1) return { ok: false, error: "code_locked" };

  if (!sameHex(hashCode(purpose, record.tokenHash, code), record.codeHash)) {
    return { ok: false, error: "code_invalid", attemptsLeft: Math.max(0, MAX_CODE_ATTEMPTS - record.attempts - 1) };
  }
  return { ok: true, record };
}

/**
 * Validate, run `apply(record, tx)`, then claim the token, all in one transaction (the
 * contract's `consumeEmailToken(input)` extended with `{apply}`; accepted by the orchestrator
 * on 2026-11-29, GAP-3). Do the work that can fail inside `apply`, using `tx`. If
 * `apply` throws, nothing is consumed. If another request claimed it first, the
 * transaction rolls back and the result is `link_used`.
 * @template T
 * @param {{purpose:string, token?:unknown, email?:string, code?:string}} input
 * @param {{apply?:(record:object, tx:object)=>Promise<T>}} [options]
 * @returns {Promise<{ok:true, record:object, result:T}|{ok:false, error:string, attemptsLeft?:number}>}
 */
export async function consumeEmailToken(input, { apply } = {}) {
  const checked = await checkEmailToken(input);
  if (!checked.ok) return checked;
  const { record } = checked;
  try {
    const result = await prisma.$transaction(async (tx) => {
      const value = apply ? await apply(record, tx) : undefined;
      const claimed = await tx.emailToken.updateMany({ where: { id: record.id, consumedAt: null }, data: { consumedAt: new Date() } });
      if (claimed.count !== 1) throw new AlreadyConsumed();
      return value;
    });
    return { ok: true, record, result };
  } catch (err) {
    if (err instanceof AlreadyConsumed) return { ok: false, error: "link_used" };
    throw err;
  }
}

/**
 * Consume every live token of one purpose for a user (e.g. revoke an invite).
 * @param {{userId:string, purpose:string}} input
 * @returns {Promise<number>} how many were revoked
 */
export async function revokeEmailTokens({ userId, purpose }) {
  const { count } = await prisma.emailToken.updateMany({ where: { userId, purpose, consumedAt: null }, data: { consumedAt: new Date() } });
  return count;
}
