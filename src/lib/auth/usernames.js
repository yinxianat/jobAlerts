/**
 * Username rules (plan §7.1): 3–30 chars of [a-z0-9_.-], case-insensitive unique, reserved
 * names blocked. Suggestions are derived from the email local part.
 */
import { randomInt } from "node:crypto";
import prisma from "../db.js";
import { USERNAME_MAX, USERNAME_MIN, USERNAME_PATTERN } from "../limits.js";

export const RESERVED_USERNAMES = Object.freeze(new Set([
  "admin", "administrator", "root", "support", "system", "sysadmin", "help", "info", "security", "staff",
  "careerplans", "official", "moderator", "owner", "api", "www", "mail", "noreply", "no-reply", "postmaster",
  "abuse", "webmaster", "test", "null", "undefined", "me", "settings", "login", "register", "today",
]));

/**
 * @param {unknown} value
 * @returns {{ok:true, username:string}|{ok:false, message:string}} username is lowercased
 */
export function validateUsername(value) {
  if (typeof value !== "string" || value.trim() === "") return { ok: false, message: "Choose a username." };
  const username = value.trim().toLowerCase();
  if (username.length < USERNAME_MIN) return { ok: false, message: `Use at least ${USERNAME_MIN} characters.` };
  if (username.length > USERNAME_MAX) return { ok: false, message: `Use at most ${USERNAME_MAX} characters.` };
  if (!USERNAME_PATTERN.test(username)) return { ok: false, message: "Use only lowercase letters, numbers, dots, dashes and underscores." };
  if (RESERVED_USERNAMES.has(username)) return { ok: false, message: "That username is reserved. Choose another." };
  return { ok: true, username };
}

/**
 * A username derived from an email local part, or null when nothing usable remains.
 * @param {string} email
 * @returns {string|null}
 */
export function usernameFromEmail(email) {
  const local = String(email).split("@")[0].toLowerCase().split("+")[0].replace(/[^a-z0-9_.-]/g, "").slice(0, USERNAME_MAX);
  return validateUsername(local).ok ? local : null;
}

/**
 * @param {string} username already validated
 * @returns {Promise<boolean>}
 */
export async function isUsernameAvailable(username) {
  const existing = await prisma.user.findUnique({ where: { username }, select: { id: true } });
  return !existing;
}

/**
 * Two free usernames close to `base`.
 * @param {string} base
 * @returns {Promise<string[]>}
 */
export async function suggestUsernames(base) {
  const stem = String(base).toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, USERNAME_MAX - 4) || "user";
  const padded = stem.length >= USERNAME_MIN ? stem : `${stem}${"0".repeat(USERNAME_MIN - stem.length)}`;
  const candidates = new Set();
  while (candidates.size < 8) candidates.add(`${padded}${randomInt(10, 9999)}`);
  const taken = await prisma.user.findMany({ where: { username: { in: [...candidates] } }, select: { username: true } });
  const takenSet = new Set(taken.map((u) => u.username));
  return [...candidates].filter((c) => !takenSet.has(c) && validateUsername(c).ok).slice(0, 2);
}
