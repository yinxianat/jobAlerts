// Today (UX §7): run states, the "no new jobs" rule, Check now progress and its rate limit.
// The "missed" and scheduled-run "running" states need control of today's scheduled run; they
// live in e2e/late/today-run.spec.mjs, which runs after everything else.
import { test, expect, sql, board, jobs, addCompany, ghBoard, waitRun, forceCheck } from "./support/fixtures.mjs";

test.describe("Today @ui", () => {
  test("no companies yet → 'You're not watching any companies yet.' + Add a company", async ({ page, user }) => {
    await page.goto("/today");
    await expect(page.getByText("You're not watching any companies yet.")).toBeVisible();
    await page.getByRole("link", { name: "Add a company" }).click();
    await expect(page).toHaveURL(/\/companies\/new/);
  });

  test("new matches grouped by company, open one, Mark all seen → 'No new matching roles since yesterday' only when all OK", async ({ page, user }) => {
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1, 2]) });
    const added = await addCompany(user.api, b.url);
    await page.goto("/today");
    await expect(page.getByRole("heading", { name: /New matches \(2\)/ })).toBeVisible();
    await expect(page.getByRole("link", { name: added.company.name })).toBeVisible();
    await expect(page.getByText("1 of 1 hiring pages OK")).toBeVisible();
    await page.getByRole("button", { name: "Mark all seen" }).click();
    await expect(page.getByText(/No new matching roles since yesterday\. Your 1 hiring page was checked/)).toBeVisible();
  });

  test("[QA-3] 'Checked {time}' comes from my pages' latest checks (R2-4), never from a run that didn't include them", async ({ page, user }) => {
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1]) });
    const added = await addCompany(user.api, b.url);
    const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
    const [sched] = await sql(`SELECT id FROM "CheckRun" WHERE "scheduleKey" = $1`, [`daily:${localDate}`]);
    const [{ n }] = await sql(`SELECT count(*)::int AS n FROM "SourceCheck" WHERE "runId" = $1 AND "sourceId" = $2`, [sched?.id ?? "", added.source.id]);
    test.skip(!sched || n > 0, "today's scheduled run already covers this source");
    // Scenario from R2-4: the scheduled run finished at 06:02 (without my page); my manual check
    // ran later. Pin both times so the assertion is exact: scheduled = 06:02 PT, manual = 3 min ago.
    const manualAt = new Date(Date.now() - 3 * 60_000);
    manualAt.setSeconds(0, 0);
    const pt = (d) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" }).format(d);
    const offsetH = pt(new Date(`${localDate}T12:00:00Z`)).startsWith("4") ? 8 : 7; // PST/PDT
    const sixOhTwo = new Date(`${localDate}T${String(6 + offsetH).padStart(2, "0")}:02:00Z`);
    test.skip(sixOhTwo >= manualAt, "needs to run after 06:05 Pacific");
    await sql(`UPDATE "CheckRun" SET "startedAt" = $2, "finishedAt" = $2 WHERE id = $1`, [sched.id, sixOhTwo]);
    await sql(`UPDATE "SourceCheck" SET "createdAt" = $2 WHERE "sourceId" = $1`, [added.source.id, manualAt]);
    await sql(`UPDATE "CheckRun" SET "finishedAt" = $2 WHERE id = $1`, [added.firstCheckRunId, manualAt]);
    await sql(`UPDATE "CompanySource" SET "lastCheckedAt" = $2, "lastOkAt" = $2 WHERE id = $1`, [added.source.id, manualAt]);

    const t = (await user.api.get("/api/today")).json;
    expect(new Date(t.lastChecked.newestAt).getTime()).toBe(manualAt.getTime());
    expect(t.myActiveRun).toBeNull();
    await page.goto("/today");
    await expect(page.getByText(`Checked ${pt(manualAt)} PT`).first()).toBeVisible();
    // The 06:02 finish of a run that had none of my pages is never shown.
    await expect(page.getByText(/6:02 AM/)).toHaveCount(0);
  });

  test("R2-4: a running manual check is myActiveRun and its progress survives a reload", async ({ page, user }) => {
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1]) });
    const added = await addCompany(user.api, b.url);
    await sql(`UPDATE "CompanySource" SET "lastOkAt" = "lastOkAt" - interval '1 hour' WHERE id = $1`, [added.source.id]);
    await board("greenhouse", b.key, { jobs: jobs([1, 2]), delayMs: 6_000 }); // < 10 s fetch timeout (orchestrator fix, round 2)
    const r = await user.api.post("/api/check-runs", {});
    expect(r.status, r.text).toBe(202);
    const t = (await user.api.get("/api/today")).json;
    expect(t.myActiveRun?.checkRunId).toBe(r.json.checkRunId);
    expect(t.myActiveRun.sourcesTotal).toBe(1);
    await page.goto("/today");
    await expect(page.getByText(/Checking now… 0 of 1/)).toBeVisible();
    await page.reload();
    await expect(page.getByText(/Checking now… 0 of 1/)).toBeVisible();
    await expect(page.getByRole("heading", { name: /New matches \(2\)/ })).toBeVisible({ timeout: 45_000 });
    expect((await user.api.get("/api/today")).json.myActiveRun).toBeNull();
  });

  test("R2-8: possible matches (40–59) sit under a collapsed 'Possible matches (n)', outside the headline count", async ({ page, user }) => {
    const b = ghBoard();
    // "Software Engineer" scores 68 (strong); "Software Developer" 53 (possible).
    await board("greenhouse", b.key, { jobs: [{ id: 1, title: "Software Engineer", location: "Remote (US)" }, { id: 2, title: "Software Developer", location: "Remote (US)" }] });
    await addCompany(user.api, b.url);
    await page.goto("/today");
    await expect(page.getByRole("heading", { name: /New matches \(1\)/ })).toBeVisible();
    await expect(page.getByText("Possible matches (1)")).toBeVisible();
    await expect(page.getByRole("link", { name: "Software Developer", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Show" }).click();
    await expect(page.getByRole("link", { name: "Software Developer", exact: true })).toBeVisible();
  });

  test("Check now: live progress 'Checking now… x of y', finish toast, then the 10-minute limit with a countdown", async ({ page, user }) => {
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1, 2]) });
    const added = await addCompany(user.api, b.url);
    await sql(`UPDATE "CompanySource" SET "lastOkAt" = "lastOkAt" - interval '1 hour' WHERE id = $1`, [added.source.id]);
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3]), delayMs: 6000 });
    await page.goto("/today");
    await page.getByRole("button", { name: "Check now" }).click();
    await expect(page.getByText(/Checking now… 0 of 1/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Check now" })).toBeDisabled();
    await expect(page.getByRole("paragraph").filter({ hasText: "Check finished. 1 new match." })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole("heading", { name: /New matches \(3\)/ })).toBeVisible();
    await page.getByRole("button", { name: "Check now" }).click();
    await expect(page.getByText(/You checked recently\. You can check again in/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /Try again in \d+ min/ })).toBeVisible();
  });

  test("a flag offers its actions: Dismiss for today hides it until the next run", async ({ page, user }) => {
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3, 4]) });
    const added = await addCompany(user.api, b.url);
    await board("greenhouse", b.key, { jobs: [] });
    await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id));
    await page.goto("/today");
    await expect(page.getByText(/went from 4 roles to 0 overnight/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Dismiss for today" })).toBeVisible();
    await page.getByRole("button", { name: "Dismiss for today" }).click();
    await expect(page.getByText(/went from 4 roles to 0 overnight/)).toHaveCount(0);
    await page.reload();
    await expect(page.getByText(/went from 4 roles to 0 overnight/)).toHaveCount(0);
    // Dismissing never makes it "all OK".
    await expect(page.getByText(/No new matching roles since yesterday/)).toHaveCount(0);
  });

  test("a non-admin sees 'Hide these for me' (not 'Accept as real') on a suspicious drop, and it works", async ({ page, user }) => {
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3, 4]) });
    const added = await addCompany(user.api, b.url);
    await board("greenhouse", b.key, { jobs: [] });
    await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id));
    await page.goto("/today");
    await expect(page.getByRole("button", { name: /Accept as real/ })).toHaveCount(0);
    await page.getByRole("button", { name: /Hide these for me/ }).click();
    await expect(page.getByRole("heading", { name: /New matches/ })).toContainText("(0)");
  });

  test("Today's API error shows a message and Try again", async ({ page, user }) => {
    await page.route("**/api/today", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "server_error", message: "Something went wrong on our side." }) }));
    await page.goto("/today");
    await expect(page.getByText("We couldn't load Today.")).toBeVisible();
    await page.unroute("**/api/today");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("You're not watching any companies yet.")).toBeVisible();
  });
});
