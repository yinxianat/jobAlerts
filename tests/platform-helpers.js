/**
 * Test helpers for the Platform suites. Adapted from AhaReading tests/platform-helpers.js on 2026-11-27.
 * DB-backed suites use the real test database (setup.js repoints DATABASE_URL at it) and call
 * `resetDatabase()` in beforeEach.
 */
import { vi } from "vitest";
import prisma from "#lib/db.js";

export const ORIGIN = "http://localhost:3000";

/**
 * A JSON request as the browser sends it: same-origin `Origin` unless overridden.
 * @param {string} url path
 * @param {{method?:string, body?:unknown, headers?:Record<string,string>, cookie?:string}} [options]
 * @returns {Request}
 */
export function jsonRequest(url, { method = "POST", body, headers = {}, cookie } = {}) {
  const h = { "content-type": "application/json", origin: ORIGIN, "x-real-ip": "203.0.113.7", "user-agent": "Mozilla/5.0 (Macintosh; Mac OS X 14_0) Chrome/130.0", ...headers };
  if (cookie) h.cookie = cookie;
  if (method === "GET" || method === "HEAD") delete h.origin;
  return new Request(`${ORIGIN}${url}`, { method, headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
}

/** @param {Response} res @returns {string|null} "name=value" of the first Set-Cookie, for the next request */
export function cookieFrom(res) {
  const raw = res.headers.get("set-cookie");
  return raw ? raw.split(";")[0] : null;
}

/** Snapshot process.env and return a restore function. */
export function snapshotEnv() {
  const saved = { ...process.env };
  return () => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  };
}

/** Standard env for the auth suites. */
export function authEnv() {
  process.env.SESSION_SECRET = "s".repeat(64);
  process.env.EMAIL_TOKEN_SECRET = "e".repeat(64);
  process.env.BASE_URL = ORIGIN;
  process.env.DEV_EMAIL_LINKS = "1";
  process.env.ADMIN_EMAILS = "";
  delete process.env.RAILWAY_ENVIRONMENT;
  process.env.NODE_ENV = "test";
}

let tables = null;
/** Empty every application table (never _prisma_migrations). */
export async function resetDatabase() {
  tables ??= (await prisma.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`).map((r) => `"${r.tablename}"`);
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.join(", ")} RESTART IDENTITY CASCADE`);
}

/** Credential-shaped strings built at runtime so no literal trips a scanner (Leeway rule 55). */
export const fakeCreds = {
  anthropic: () => ["sk", "ant", "api03", "A".repeat(24)].join("-"),
  openai: () => ["sk", "proj", "B".repeat(32)].join("-"),
  google: () => ["AI", "za", "C".repeat(35)].join(""),
  github: () => ["ghp", "D".repeat(36)].join("_"),
  jwt: () => ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiJ1c2VyMSJ9", "E".repeat(43)].join("."),
  hexToken: () => "ab".repeat(32),
  connection: () => ["postgres", "://", "admin", ":", "hunter", "2", "@", "db.internal:5432/app"].join(""),
};

/**
 * A Prisma stand-in whose `model.method` is a lazily created vi.fn (from AhaReading), for
 * suites that must not touch the database. Call `_reset()` in beforeEach.
 */
export function makePrismaMock() {
  const models = new Map();
  const root = {
    $transaction: vi.fn(async (ops) => (Array.isArray(ops) ? Promise.all(ops) : ops(proxy))),
    $queryRaw: vi.fn(async () => []),
    $executeRaw: vi.fn(async () => 0),
    _reset() {
      models.clear();
      root.$transaction.mockClear();
      root.$queryRaw.mockReset().mockImplementation(async () => []);
      root.$executeRaw.mockReset().mockImplementation(async () => 0);
    },
  };
  const proxy = new Proxy(root, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop !== "string" || prop === "then") return undefined;
      if (!models.has(prop)) {
        const fns = new Map();
        models.set(prop, new Proxy({}, { get(_, method) {
          if (typeof method !== "string" || method === "then") return undefined;
          if (!fns.has(method)) fns.set(method, vi.fn());
          return fns.get(method);
        } }));
      }
      return models.get(prop);
    },
  });
  return proxy;
}
