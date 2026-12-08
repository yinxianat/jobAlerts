/**
 * Shared Playwright fixtures and API helpers for the CareerPlans e2e suite.
 * - `user`: a fresh onboarded user (profile titles: "Software Engineer") signed in on the context.
 * - `api(token)`: a tiny same-origin JSON client for a session token (sends Origin, per CSRF rules).
 * - addCompany(): probe → poll → POST /api/companies → wait until the first check run is done.
 * - forceCheck(): enqueue a real manual check of one source without the in-memory Check now
 *   limiter (inserts the same CheckRun, CheckRunSource row and source.check WorkItem that createRunWithChecks does,
 *   including join step 3: a copy of an already-settled joined item's result).
 */
import { test as base, expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { BASE, addSession, board, createUser, jobs, sql, uid } from "./db.mjs";

export { expect, sql, board, jobs, createUser, addSession, uid };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A unique documentation-range IP per test, so per-IP auth limits never leak across tests. */
export function testIp() {
  const b = randomBytes(2);
  return `198.18.${b[0]}.${b[1] % 250 + 1}`;
}

export function api(token, { ip = testIp() } = {}) {
  const call = async (method, path, body) => {
    const headers = { Origin: BASE, "x-real-ip": ip };
    if (token) headers.Cookie = `cp_session=${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text, headers: res.headers };
  };
  return {
    get: (p) => call("GET", p),
    post: (p, b = {}) => call("POST", p, b),
    patch: (p, b = {}) => call("PATCH", p, b),
    put: (p, b = {}) => call("PUT", p, b),
    del: (p, b) => call("DELETE", p, b),
  };
}

export async function waitFor(fn, { timeout = 60_000, interval = 500, message = "condition" } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${message}; last=${JSON.stringify(last)}`);
}

export async function waitWork(client, id, timeout = 60_000) {
  return waitFor(async () => {
    const r = await client.get(`/api/work/${id}`);
    return ["DONE", "FAILED", "CANCELLED"].includes(r.json?.status) /* R2-1: uppercase */ ? r.json : null;
  }, { timeout, message: `work ${id}` });
}

export async function waitRun(client, runId, timeout = 90_000) {
  return waitFor(async () => {
    const r = await client.get(`/api/check-runs/${runId}`);
    const s = r.json;
    return s && ["DONE", "PARTIAL", "FAILED"].includes(s.status) && s.matching === "done" ? s : null;
  }, { timeout, message: `run ${runId}` });
}

/** Probe a board URL; returns the finished work item. */
export async function probe(client, url) {
  const r = await client.post("/api/sources/probe", { url });
  expect(r.status, r.text).toBe(202);
  return { id: r.json.workItemId, work: await waitWork(client, r.json.workItemId) };
}

/** Add a company by URL for a user, wait for its first check (and matching). */
export async function addCompany(client, url, extra = {}) {
  const p = await probe(client, url);
  const r = await client.post("/api/companies", { probeWorkItemId: p.id, ...extra });
  expect(r.status, r.text).toBe(201);
  const run = r.json.firstCheckRunId ? await waitRun(client, r.json.firstCheckRunId) : null;
  if (r.json.matchWorkItemId) await waitWork(client, r.json.matchWorkItemId);
  return { ...r.json, run, probe: p };
}

/** A real manual check of one source, bypassing only the in-memory Check now limiter. */
export async function forceCheck(client, userId, sourceId) {
  const runId = uid("run");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
  await sql(`UPDATE "CompanySource" SET "lastOkAt" = "lastOkAt" - interval '1 hour' WHERE id = $1`, [sourceId]);
  await sql(
    `INSERT INTO "CheckRun" (id, trigger, "requestedById", "localDate", status, matching, "sourcesTotal", "createdAt") VALUES ($1,'MANUAL',$2,$3,'QUEUED','pending',1,(now() AT TIME ZONE 'UTC'))`,
    [runId, userId, today]
  );
  // Join an active check if there is one (as the app does: a PENDING CheckRunSource row pointing at it, S-1);
  // else enqueue a new one and point the row at it.
  const joined = await sql(
    `WITH active AS (SELECT id FROM "WorkItem" WHERE "dedupeKey" = $1 AND status IN ('QUEUED','RUNNING') FOR SHARE)
     INSERT INTO "CheckRunSource" ("runId", "sourceId", state, "workItemId", "createdAt")
     SELECT $2, $3, 'PENDING', id, (now() AT TIME ZONE 'UTC') FROM active RETURNING "workItemId"`,
    [`check:${sourceId}`, runId, sourceId]
  );
  if (joined.length > 0) {
    // Join step 3 (ENG-S1-5), a new statement as in createRunWithChecks: if the joined item is
    // already settled, this run gets a copy of that item's own result (only while the row is still
    // PENDING: a settle that came in between has already given it one).
    const workItemId = joined[0].workItemId;
    const checkId = uid("sc");
    await sql(
      `WITH s AS (SELECT * FROM "SourceCheck" WHERE "workItemId" = $1 ORDER BY "createdAt" LIMIT 1),
       r AS (UPDATE "CheckRunSource" SET state = 'DONE', "settledAt" = (now() AT TIME ZONE 'UTC'), "sourceCheckId" = $4
             WHERE "runId" = $2 AND "sourceId" = $3 AND state = 'PENDING' AND EXISTS (SELECT 1 FROM s) RETURNING "runId"),
       c AS (INSERT INTO "SourceCheck" (id, "runId", "sourceId", "workItemId", outcome, "errorCode", "httpStatus", "jobCount", complete, "newCount", "closedCount", "durationMs", "createdAt")
             SELECT $4, $2, $3, $1, s.outcome, s."errorCode", s."httpStatus", s."jobCount", s.complete, s."newCount", s."closedCount", s."durationMs", (now() AT TIME ZONE 'UTC') FROM s, r
             RETURNING outcome, "newCount", "closedCount")
       UPDATE "CheckRun" k SET
         "sourcesOk" = k."sourcesOk" + (c.outcome = 'OK')::int,
         "sourcesFailed" = k."sourcesFailed" + (c.outcome = 'FAILED')::int,
         "sourcesSuspicious" = k."sourcesSuspicious" + (c.outcome = 'SUSPICIOUS')::int,
         "sourcesSkipped" = k."sourcesSkipped" + (c.outcome = 'SKIPPED')::int,
         "newPostings" = k."newPostings" + c."newCount", "closedPostings" = k."closedPostings" + c."closedCount"
       FROM c WHERE k.id = $2`,
      [workItemId, runId, sourceId, checkId]
    );
    // Then, as createRunWithChecks does, finish the run when nothing is pending (else the item's
    // match items' done hook finishes it).
    await sql(
      `UPDATE "CheckRun" k SET
         status = (CASE WHEN k."sourcesFailed" + k."sourcesSuspicious" = 0 THEN 'DONE' WHEN k."sourcesOk" + k."sourcesSkipped" = 0 THEN 'FAILED' ELSE 'PARTIAL' END)::"RunStatus",
         matching = 'done', "startedAt" = COALESCE(k."startedAt", (now() AT TIME ZONE 'UTC')), "finishedAt" = (now() AT TIME ZONE 'UTC')
       WHERE k.id = $1 AND k."finishedAt" IS NULL
         AND NOT EXISTS (SELECT 1 FROM "CheckRunSource" WHERE "runId" = $1 AND state = 'PENDING')
         AND NOT EXISTS (SELECT 1 FROM "MatchLink" l JOIN "WorkItem" w ON w.id = l."matchItemId" WHERE l."checkItemId" = $2 AND w.status IN ('QUEUED', 'RUNNING'))`,
      [runId, workItemId]
    );
  } else {
    const itemId = uid("wi");
    await sql(
      `INSERT INTO "WorkItem" (id, type, payload, "dedupeKey", status, priority, attempts, "maxAttempts", "runAfter", scheduled, "createdAt")
       VALUES ($1,'source.check',$2::jsonb,$3,'QUEUED',2,0,2,(now() AT TIME ZONE 'UTC'),false,(now() AT TIME ZONE 'UTC'))`,
      [itemId, JSON.stringify({ sourceId }), `check:${sourceId}`]
    );
    await sql(
      `INSERT INTO "CheckRunSource" ("runId", "sourceId", state, "workItemId", "createdAt") VALUES ($1,$2,'PENDING',$3,(now() AT TIME ZONE 'UTC'))`,
      [runId, sourceId, itemId]
    );
  }
  return runId;
}

/** Board key + URL for a fresh Greenhouse mock board. */
export function ghBoard(prefix = "qa") {
  const key = `${prefix}${randomBytes(4).toString("hex")}`;
  return { key, url: `https://boards.greenhouse.io/${key}` };
}

export const test = base.extend({
  ip: async ({}, use) => use(testIp()),
  extraHTTPHeaders: async ({ extraHTTPHeaders, ip }, use) => use({ ...extraHTTPHeaders, "x-real-ip": ip }),
  userOptions: [{}, { option: true }],
  user: async ({ context, userOptions }, use) => {
    const u = await createUser(userOptions);
    await addSession(context, u.token);
    await use({ ...u, api: api(u.token) });
  },
  issues: [
    async ({ page }, use) => {
      const list = [];
      page.on("pageerror", (e) => list.push(`pageerror: ${e.message}`));
      page.on("response", (r) => {
        if (r.status() >= 500) list.push(`HTTP ${r.status()} ${r.request().method()} ${r.url()}`);
      });
      await use(list);
    },
    { auto: true },
  ],
});

/**
 * Exploration seam for QA-9 (the client waits for "DONE" but GET /api/work returns "done").
 * Only with QA9_WORKAROUND=1: upper-cases the work status so the screens *after* a probe can be
 * explored. The committed suite runs without it, so QA-9 blocks those flows until it's fixed.
 */
export async function qa9Workaround(page) {
  if (process.env.QA9_WORKAROUND !== "1") return;
  await page.route("**/api/work/*", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const body = await res.json().catch(() => null);
    if (body && typeof body.status === "string") body.status = body.status.toUpperCase();
    await route.fulfill({ response: res, json: body });
  });
}
