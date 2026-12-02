/**
 * QA test helpers that talk to the QA database and the mock board server directly.
 * - createUser(): a user row with a real scrypt password and a full session, made the same way
 *   the app makes them (HMAC-SHA256(SESSION_SECRET, token)), so suites don't spend the auth
 *   rate limits.
 * - age*(): move timestamps back so the 15-minute "checked recently" skip and the 10-minute
 *   Check now limit don't make freshness tests wait.
 * - board(): switch a mock board's state.
 */
import { createHmac, randomBytes, scryptSync } from "node:crypto";
import pg from "pg";

// ENG-P1: Prisma stores UTC in `timestamp without time zone`. node-postgres sends a JS Date as local time
// with an offset, which Postgres drops for that column type, so send Dates as UTC instead.
pg.defaults.parseInputDatesAsUTC = true;
import dotenv from "dotenv";

dotenv.config({ quiet: true });

export const QA_DB = process.env.QA_DATABASE_URL || `postgresql://${process.env.USER}@localhost:5432/careerplans_qa`;

/**
 * Why a database URL is unsafe for these helpers, or null (R3-8, SEC-R2-5). The late-serial
 * specs delete runs, pause sources and demote admins, so only a local database whose name
 * ends in `_qa` is allowed.
 * @param {string} url
 * @returns {string|null}
 */
export function qaDatabaseProblem(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return "QA_DATABASE_URL is not a valid postgresql:// URL.";
  }
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!name.endsWith("_qa")) return `QA_DATABASE_URL names database "${name || "(none)"}", which does not end in _qa.`;
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) return `QA_DATABASE_URL host "${host}" is not local (localhost or 127.0.0.1).`;
  return null;
}

const QA_DB_PROBLEM = qaDatabaseProblem(QA_DB);
if (QA_DB_PROBLEM) throw new Error(`Refusing to run e2e helpers: ${QA_DB_PROBLEM}`);
export const BASE = "http://localhost:3100";
export const MOCK = "http://127.0.0.1:4555";
export const PASSWORD = "Qa-Password-2026!";

let pool;
export function db() {
  if (!pool) pool = new pg.Pool({ connectionString: QA_DB, max: 4 });
  return pool;
}

export async function sql(text, params = []) {
  const res = await db().query(text, params);
  return res.rows;
}

export const uid = (p = "qa") => `${p}${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;

let cachedHash;
function passwordHash() {
  if (cachedHash) return cachedHash;
  const salt = randomBytes(16);
  const key = scryptSync(PASSWORD, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  cachedHash = `scrypt$32768$8$1$${salt.toString("base64")}$${key.toString("base64")}`;
  return cachedHash;
}

export function hashSessionToken(token) {
  return createHmac("sha256", process.env.SESSION_SECRET).update(token).digest("hex");
}

/** Insert a full session for userId; returns the cookie value. */
export async function mintSession(userId, { days = 90 } = {}) {
  const token = randomBytes(32).toString("base64url");
  await sql(
    `INSERT INTO "Session" (id, "userId", "tokenHash", scope, "createdAt", "expiresAt", "lastSeenAt", "ipHint")
     VALUES ($1,$2,$3,'full',(now() AT TIME ZONE 'UTC'),(now() AT TIME ZONE 'UTC') + ($4 || ' days')::interval,(now() AT TIME ZONE 'UTC'),'qa')`,
    [uid("s"), userId, hashSessionToken(token), String(days)]
  );
  return token;
}

/**
 * Create an onboarded, verified user with a password, a profile and a session.
 * @returns {Promise<{id, email, username, token, password}>}
 */
export async function createUser({ role = "USER", onboarded = true, profile = true, username } = {}) {
  const id = uid("u");
  const name = username || id.toLowerCase();
  const email = `${name}@example.test`;
  await sql(
    `INSERT INTO "User" (id, email, "canonicalEmail", "emailVerifiedAt", username, "passwordHash", role, status, "selfRegistered", "onboardedAt", "createdAt", "updatedAt")
     VALUES ($1,$2,$2,(now() AT TIME ZONE 'UTC'),$3,$4,$5::"Role",'ACTIVE',false,$6,(now() AT TIME ZONE 'UTC'),(now() AT TIME ZONE 'UTC'))`,
    [id, email, name, passwordHash(), role, onboarded ? new Date() : null]
  );
  if (profile) {
    await sql(
      `INSERT INTO "Profile" ("userId", titles, "roleFamilies", skills, seniorities, locations, "remoteOk", "onsiteOk", "excludeKeywords", "profileHash", "updatedAt")
       VALUES ($1, ARRAY['Software Engineer'], ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::"Seniority"[], '[]'::jsonb, true, true, ARRAY[]::text[], 'qa', (now() AT TIME ZONE 'UTC'))`,
      [id]
    );
  }
  const token = await mintSession(id);
  return { id, email, username: name, token, password: PASSWORD };
}

export async function addSession(context, token) {
  await context.addCookies([{ name: "cp_session", value: token, url: BASE, httpOnly: true, sameSite: "Lax" }]);
}

/** Switch a mock board. */
export async function board(platform, key, state) {
  const res = await fetch(`${MOCK}/__boards/${platform}/${encodeURIComponent(key)}`, { method: "PUT", body: JSON.stringify(state) });
  if (!res.ok) throw new Error(`mock board PUT failed ${res.status}`);
}
export async function boardHits(platform, key) {
  const res = await fetch(`${MOCK}/__boards/${platform}/${encodeURIComponent(key)}`);
  return (await res.json()).hits;
}

/** Jobs helper: n "Software Engineer" jobs with stable ids. */
export const jobs = (ids, extra = {}) => ids.map((id) => ({ id, title: extra.title?.(id) ?? `Software Engineer ${id}`, location: "Remote (US)", content: extra.content?.(id) }));

/** Make a source look checked long ago, so the next manual check isn't skipped as "checked recently". */
export async function ageSource(sourceId) {
  await sql(`UPDATE "CompanySource" SET "lastOkAt" = "lastOkAt" - interval '1 hour', "lastCheckedAt" = "lastCheckedAt" - interval '1 hour' WHERE id = $1`, [sourceId]);
}

/** Make the user's manual runs look old (the in-memory Check now limiter is the web process's; see checkNow()). */
export async function ageRuns(userId) {
  await sql(`UPDATE "CheckRun" SET "createdAt" = "createdAt" - interval '1 hour' WHERE "requestedById" = $1`, [userId]);
}

export async function closeDb() {
  if (pool) await pool.end();
  pool = undefined;
}
