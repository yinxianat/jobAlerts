// Global-state tests that run after everything else (project "late-serial"):
// - Today "missed" and scheduled-run "running" states need control of today's `daily:<date>` run.
// - Zero-admin protection needs every other admin out of the way.
import { spawn } from "node:child_process";
import { test, expect, sql, board, jobs, api, createUser, addCompany, ghBoard, waitFor } from "../support/fixtures.mjs";
import { addSession } from "../support/db.mjs";

test.describe.configure({ mode: "serial" });

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());

test("Today 'missed': no scheduled run by 07:00 → \"This morning's check didn't run.\" + Check now, never 'no new jobs'", async ({ page, context }) => {
  const pacificHour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hour12: false }).format(new Date()));
  test.skip(pacificHour < 7, "only after 07:00 Pacific");
  const u = await createUser();
  const c = api(u.token);
  const b = ghBoard("late");
  await board("greenhouse", b.key, { jobs: jobs([1]) });
  await addCompany(c, b.url);
  await c.post("/api/today/mark-seen", {});
  await sql(`DELETE FROM "CheckRun" WHERE "scheduleKey" = $1`, [`daily:${today()}`]);
  const t = (await c.get("/api/today")).json;
  expect(t.todayRun.state).toBe("missed");
  await addSession(context, u.token);
  await page.goto("/today");
  // R3-10 (amends R2-28): every page has a complete OK check from today, so the warning becomes a calm note
  // and the all-clear is true. The "missed and not all checked" case is covered by tests/client-round2.test.js.
  await expect(page.getByText(/^The 6:00 AM check didn't run, but all your pages were checked today/)).toBeVisible();
  await expect(page.getByText("This morning's check didn't run.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Check now" }).first()).toBeVisible();
  await expect(page.getByText(/No new matching roles since yesterday\. Your 1 hiring page was checked/)).toBeVisible();
});

test("Today 'running' during the scheduled run shows 'Checking now… {done} of {total}', then the result", async ({ page, context }) => {
  test.setTimeout(180_000);
  const u = await createUser();
  const c = api(u.token);
  const b = ghBoard("late");
  await board("greenhouse", b.key, { jobs: jobs([1]) });
  const added = await addCompany(c, b.url);
  // Keep the scheduled run small: an admin pause on every other source.
  await sql(`UPDATE "CompanySource" SET "adminPausedAt" = (now() AT TIME ZONE 'UTC') WHERE id <> $1 AND "adminPausedAt" IS NULL`, [added.source.id]);
  await sql(`DELETE FROM "CheckRun" WHERE "scheduleKey" = $1`, [`daily:${today()}`]);
  await board("greenhouse", b.key, { jobs: jobs([1, 2]), delayMs: 12_000 });
  // A second worker (a deploy overlap): its first scheduler tick creates today's run.
  const env = { ...process.env, DATABASE_URL: process.env.QA_DATABASE_URL || `postgresql://${process.env.USER}@localhost:5432/careerplans_qa`, BASE_URL: "http://localhost:3100", AI_MOCK: "1", DEV_EMAIL_LINKS: "1", SOURCE_FETCH_ALLOWLIST: "127.0.0.1:4555", SOURCE_API_BASE_OVERRIDE: "http://127.0.0.1:4555", ADMIN_EMAILS: "qa-admin@example.test" };
  const worker = spawn(process.execPath, ["--env-file-if-exists=.env", "scripts/worker.mjs"], { env, stdio: "ignore" });
  try {
    await waitFor(async () => (await c.get("/api/today")).json.todayRun.state === "running", { timeout: 30_000, message: "todayRun running" });
    await addSession(context, u.token);
    await page.goto("/today");
    await expect(page.getByText(/Checking now… \d+ of 1/)).toBeVisible();
    await waitFor(async () => (await c.get("/api/today")).json.todayRun.state === "done", { timeout: 90_000, message: "todayRun done" });
    await page.reload();
    await expect(page.getByRole("heading", { name: /New matches \(\d+\)/ })).toBeVisible();
    const t = (await c.get("/api/today")).json;
    expect(t.todayRun.sourcesTotal).toBe(1);
    expect(t.todayRun.sourcesDone).toBe(1);
  } finally {
    worker.kill("SIGTERM");
  }
});

test("R2-5: a scheduled run with no progress for 20+ min is 'stalled': the copy and an enabled Check now", async ({ page, context }) => {
  const u = await createUser();
  const c = api(u.token);
  const b = ghBoard("late");
  await board("greenhouse", b.key, { jobs: jobs([1]) });
  const added = await addCompany(c, b.url);
  await c.post("/api/today/mark-seen", {});
  const date = today();
  await sql(`DELETE FROM "CheckRun" WHERE "scheduleKey" = $1`, [`daily:${date}`]);
  const runId = `stall${Date.now().toString(36)}`;
  await sql(
    `INSERT INTO "CheckRun" (id, trigger, "scheduleKey", "localDate", status, matching, "sourcesTotal", "startedAt", "createdAt")
     VALUES ($1,'SCHEDULED',$2,$3,'RUNNING','pending',1,(now() AT TIME ZONE 'UTC') - interval '30 minutes',(now() AT TIME ZONE 'UTC') - interval '30 minutes')`,
    [runId, `daily:${date}`, date]
  );
  // Its check item is stuck: queued far in the future, so no worker picks it up (a crashed run).
  await sql(
    `INSERT INTO "WorkItem" (id, type, payload, "dedupeKey", status, priority, attempts, "maxAttempts", "runAfter", scheduled, "createdAt")
     VALUES ($1,'source.check',$2::jsonb,$3,'QUEUED',5,0,2,(now() AT TIME ZONE 'UTC') + interval '1 day',true,(now() AT TIME ZONE 'UTC') - interval '30 minutes')`,
    [`${runId}wi`, JSON.stringify({ sourceId: added.source.id }), `check:${added.source.id}`]
  );
  await sql(
    `INSERT INTO "CheckRunSource" ("runId", "sourceId", state, "workItemId", "createdAt") VALUES ($1,$2,'PENDING',$3,(now() AT TIME ZONE 'UTC') - interval '30 minutes')`,
    [runId, added.source.id, `${runId}wi`]
  );
  try {
    expect((await c.get("/api/today")).json.todayRun.state).toBe("stalled");
    await addSession(context, u.token);
    await page.goto("/today");
    await expect(page.getByText("This morning's check is taking much longer than usual.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Check now" }).first()).toBeEnabled();
    // R3-10 (amends R2-28): this user's only page already has a complete OK check from today (the first check
    // when the company was added), so the all-clear is true while the morning run is stalled. The "stalled and
    // not all checked" wording ("didn't finish") is covered by tests/client-round2.test.js and client-round3.test.js.
    await expect(page.getByText(/No new matching roles since yesterday\. Your 1 hiring page was checked/)).toBeVisible();
  } finally {
    await sql(`DELETE FROM "WorkItem" WHERE id = $1`, [`${runId}wi`]);
    // Don't leave a fake RUNNING daily run behind (round 1 left one; it confused later passes).
    await sql(`DELETE FROM "CheckRun" WHERE id = $1`, [runId]);
  }
});

test("zero-admin protection: the last admin can't demote or disable themselves (409 last_admin)", async () => {
  const admin = await createUser({ role: "ADMIN" });
  const a = api(admin.token);
  await sql(`UPDATE "User" SET role = 'USER' WHERE role = 'ADMIN' AND id <> $1`, [admin.id]);
  const demote = await a.patch(`/api/admin/users/${admin.id}`, { role: "USER" });
  expect(demote.status).toBe(409);
  expect(demote.json.error).toBe("last_admin");
  const disable = await a.patch(`/api/admin/users/${admin.id}`, { status: "DISABLED" });
  expect(disable.status).toBe(409);
  // Two admins demoting each other at once leave exactly one admin.
  const other = await createUser({ role: "ADMIN" });
  const o = api(other.token);
  await Promise.all([a.patch(`/api/admin/users/${other.id}`, { role: "USER" }), o.patch(`/api/admin/users/${admin.id}`, { role: "USER" })]);
  const [{ n }] = await sql(`SELECT count(*)::int AS n FROM "User" WHERE role = 'ADMIN' AND status = 'ACTIVE'`);
  expect(n).toBe(1);
});
