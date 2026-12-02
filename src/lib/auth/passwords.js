/**
 * Password hashing and policy (decision 6). Node's built-in scrypt, so there is no native
 * binding to break a fresh clone (AHA rule 17). Parameters are stored in the hash string,
 * so they can be raised later without invalidating existing hashes.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { PASSWORD_MIN, PASSWORD_MAX } from "../limits.js";
import { COMMON_PASSWORDS_TEXT } from "./common-passwords.js";

export const SCRYPT_PARAMS = Object.freeze({ N: 32768, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 });
const SALT_BYTES = 16;

function scrypt(plain, salt, { N, r, p, keylen }) {
  return new Promise((resolve, reject) => {
    scryptCb(plain, salt, keylen, { N, r, p, maxmem: SCRYPT_PARAMS.maxmem }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/**
 * @param {string} plain
 * @returns {Promise<string>} "scrypt$N$r$p$<saltB64>$<hashB64>"
 */
export async function hashPassword(plain) {
  const salt = randomBytes(SALT_BYTES);
  const { N, r, p, keylen } = SCRYPT_PARAMS;
  const key = await scrypt(String(plain), salt, { N, r, p, keylen });
  return `scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

/**
 * Constant-time comparison against a stored hash. A malformed stored value is "no match",
 * never an exception.
 * @param {string} plain
 * @param {string|null|undefined} stored
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(plain, stored) {
  if (typeof plain !== "string" || typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = parts.slice(1, 4).map((n) => Number.parseInt(n, 10));
  if (![N, r, p].every(Number.isInteger) || N > 1 << 20) return false;
  const salt = Buffer.from(parts[4], "base64");
  const expected = Buffer.from(parts[5], "base64");
  if (salt.length === 0 || expected.length === 0) return false;
  try {
    const actual = await scrypt(plain, salt, { N, r, p, keylen: expected.length });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * A real hash of a random secret. Logins for unknown identifiers verify against it so
 * their timing matches a real account's (SEC-5).
 */
let dummyHash = null;
/** @returns {Promise<string>} */
export async function getDummyHash() {
  dummyHash ??= hashPassword(randomBytes(24).toString("base64"));
  return dummyHash;
}

let commonPasswords = null;
function loadCommonPasswords() {
  commonPasswords ??= new Set(COMMON_PASSWORDS_TEXT.split("\n"));
  return commonPasswords;
}

/**
 * Password rules (decision 6). Every message names the fix (Leeway rule 63).
 * @param {unknown} plain
 * @param {{username?:string|null, email?:string|null}} [context]
 * @returns {{ok:true}|{ok:false, message:string}}
 */
export function checkPasswordPolicy(plain, { username, email } = {}) {
  if (typeof plain !== "string" || plain.length === 0) return { ok: false, message: "Enter a password." };
  if (plain.includes("\u0000")) return { ok: false, message: "Your password contains a hidden character. Retype it and try again." };
  if (plain.length < PASSWORD_MIN) return { ok: false, message: `Use at least ${PASSWORD_MIN} characters.` };
  if (plain.length > PASSWORD_MAX) return { ok: false, message: `Use at most ${PASSWORD_MAX} characters.` };
  const lower = plain.toLowerCase();
  if (loadCommonPasswords().has(lower)) return { ok: false, message: "That password is too common. Choose something less predictable, such as a few unrelated words." };
  if (username && lower === String(username).toLowerCase()) return { ok: false, message: "Your password can't be the same as your username." };
  if (email) {
    const e = String(email).toLowerCase();
    if (lower === e || lower === e.split("@")[0]) return { ok: false, message: "Your password can't be your email address." };
  }
  return { ok: true };
}
