// Phase 1a round-2 live pass: the new behaviour (R2-2…R2-22, R2-28, ORCH-R2-1) on shared,
// already-warm data as well as fresh boards.
import { test, expect, sql, board, jobs, api, createUser, addCompany, ghBoard, waitRun, waitWork, forceCheck, probe } from "./support/fixtures.mjs";
import { addSession, mintSession } from "./support/db.mjs";

test.describe("round 2", () => {
  test("ORCH-R2-1: joining a company another account checked minutes ago shows my matches as soon as the run reports done", async () => {
    const g = ghBoard("warm");
    await board("greenhouse", g.key, { jobs: jobs([1, 2, 3]) });
    const A = await createUser();
    await addCompany(api(A.token), g.url);
    const B = await createUser();
    const b = api(B.token);
    const p = await probe(b, g.url);
    const r = await b.post("/api/companies", { probeWorkItemId: p.id });
    expect(r.status, r.text).toBe(201);
    // Poll exactly like the client (pollCheckRun): stop at the first final status with matching done.
    const run = await waitRun(b, r.json.firstCheckRunId);
    expect(run.myNewMatches).toBe(3);
    expect((await b.get("/api/jobs?tab=new")).json.counts.new).toBe(3);
    expect((await b.get("/api/today")).json.newMatches.flatMap((x) => x.jobs)).toHaveLength(3);
  });

  test("[QA-R2-1] ORCH-R2-1 in the UI: onboarding onto a warm company says 'Found 3 roles, 3 match you' and Today lists them @ui", async ({ page, context }) => {
    const g = ghBoard("warm");
    await board("greenhouse", g.key, { jobs: jobs([1, 2, 3]), companyName: "Warm QA Co" });
    const A = await createUser();
    await addCompany(api(A.token), g.url);
    const B = await createUser({ onboarded: false, profile: false });
    await addSession(context, B.token);
    await page.goto("/onboarding");
    await page.getByRole("textbox", { name: "Job titles" }).fill("Software Engineer");
    await page.getByRole("textbox", { name: "Job titles" }).press("Enter");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByLabel("Hiring page link").fill(g.url);
    await page.getByRole("button", { name: "Check this page" }).click();
    await page.getByRole("button", { name: /Add Warm QA Co/ }).click({ timeout: 20_000 });
    await expect(page.getByText(/Found 3 roles?, 3 match/)).toBeVisible({ timeout: 45_000 });
    await page.getByRole("button", { name: /Go to Today/ }).or(page.getByRole("link", { name: /Go to Today/ })).first().click();
    await expect(page.getByRole("heading", { name: /New matches \(3\)/ })).toBeVisible();
  });

  test("an incomplete check shows the muted 'We could only read part of this page today.' and no all-clear @ui", async ({ page, user }) => {
    test.setTimeout(180_000);
    const key = `qalev${Date.now().toString(36)}`;
    await board("lever", key, { generate: 3 });
    const added = await addCompany(user.api, `https://jobs.lever.co/${key}`);
    await user.api.post("/api/today/mark-seen", {});
    await board("lever", key, { generate: 2100, generatePrefix: "Barista", idBase: 500000 });
    await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id), 150_000);
    const t = (await user.api.get("/api/today")).json;
    expect(t.allSourcesOk).toBe(false);
    expect(t.flags.map((f) => [f.code, f.severity])).toEqual([["incomplete_check", "muted"]]);
    await page.goto("/today");
    await expect(page.getByText("We could only read part of this page today.").first()).toBeVisible();
    await expect(page.getByText(/No new matching roles since yesterday/)).toHaveCount(0);
  });

  test("admin-paused source: 'paused by the admin', not counted as checked, no all-clear @ui", async ({ page, user }) => {
    const g = ghBoard("ap");
    await board("greenhouse", g.key, { jobs: jobs([1]) });
    const added = await addCompany(user.api, g.url);
    await user.api.post("/api/today/mark-seen", {});
    const admin = await createUser({ role: "ADMIN" });
    const pr = await api(admin.token).patch(`/api/admin/sources/${added.source.id}`, { paused: true });
    expect(pr.status, pr.text).toBe(200);
    const t = (await user.api.get("/api/today")).json;
    expect(t.sourceSummary.paused).toBe(1);
    expect(t.allSourcesOk).toBe(false);
    await page.goto("/today");
    await expect(page.getByText(/1 hiring page paused by the admin/)).toBeVisible();
    await expect(page.getByText(/No new matching roles since yesterday/)).toHaveCount(0);
  });

  test("tracker: back-dated Applied shows 'Applied {date}' and the stale nudge @ui", async ({ page, user }) => {
    const g = ghBoard("trk");
    await board("greenhouse", g.key, { jobs: jobs([1]) });
    await addCompany(user.api, g.url);
    const j = (await user.api.get("/api/jobs?tab=new")).json.jobs[0];
    // 20 days + 2 h ago: always "No update for 20 days" whatever the time of day (setUTCHours(20) moved it forward before 20:00 UTC).
    const at = new Date(Date.now() - 20 * 86_400_000 - 2 * 3_600_000);
    const r = await user.api.patch(`/api/jobs/${j.id}`, { status: "APPLIED", at: at.toISOString() });
    expect(r.status, r.text).toBe(200);
    const row = (await user.api.get("/api/jobs?tab=applied")).json.jobs[0];
    expect(row.stale).toBe(true);
    expect(new Date(row.appliedAt).toISOString().slice(0, 10)).toBe(at.toISOString().slice(0, 10));
    await page.goto("/jobs?tab=applied");
    const label = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" }).format(at);
    await expect(page.getByText(`Applied ${label}`).first()).toBeVisible();
    await expect(page.getByText(/No update for 20 days/).first()).toBeVisible();
    // Today's Stale section links to it.
    await page.goto("/today");
    await expect(page.getByText(/1 application with no update in 14\+ days/)).toBeVisible();
  });

  test("account switching: another tab signs in as someone else → this tab never shows the old account's data @ui", async ({ context }) => {
    const A = await createUser();
    const B = await createUser();
    const g = ghBoard("swA");
    await board("greenhouse", g.key, { jobs: jobs([1]), companyName: "Only A Co" });
    await addCompany(api(A.token), g.url);
    await addSession(context, A.token);
    const t1 = await context.newPage();
    await t1.goto("/companies");
    await expect(t1.getByText("Only A Co")).toBeVisible();
    const t2 = await context.newPage();
    await t2.goto("/today");
    await t2.getByRole("heading", { name: "Today" }).waitFor(); // QA's suggested fix: isVisible() doesn't wait
    const signOut = t2.getByRole("button", { name: "Sign out" }).filter({ visible: true }).first();
    if (!(await signOut.isVisible().catch(() => false))) {
      // Phone: Sign out lives under More.
      await t2.getByRole("button", { name: "More" }).or(t2.getByRole("link", { name: "More" })).filter({ visible: true }).first().click();
    }
    await signOut.click();
    await expect(t2).toHaveURL(/\/login/);
    await t2.waitForLoadState("networkidle");
    await t2.getByLabel("Username or email").fill(B.username);
    await t2.getByLabel("Password", { exact: true }).fill(B.password);
    await t2.getByRole("button", { name: "Sign in" }).click();
    await expect(t2).toHaveURL(/\/(today|mall)/); // back to the page it left, or the home (/mall since 2026-12-16)
    await t1.bringToFront();
    await t1.evaluate(() => window.dispatchEvent(new Event("focus")));
    // Tab 1 must drop A's data: it shows B, or the sign-in page (the sign-out broadcast already moved it).
    await expect(t1.getByText(B.username).filter({ visible: true }).first().or(t1.getByRole("heading", { name: "Sign in" }))).toBeVisible({ timeout: 15_000 });
    await expect(t1.getByText("Only A Co")).toHaveCount(0);
    // And the next navigation in tab 1 is B's, never A's.
    await t1.goto("/companies");
    await expect(t1.getByText(B.username).filter({ visible: true }).first()).toBeVisible();
    await expect(t1.getByText("Only A Co")).toHaveCount(0);
  });

  test("delete account needs the password: wrong → error, right → signed out and gone @ui", async ({ page, user }) => {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Delete my account" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Your password").fill("not-my-password-1");
    await dlg.getByLabel("Type DELETE").fill("DELETE");
    await dlg.getByRole("button", { name: "Delete account" }).click();
    await expect(dlg.locator('[aria-invalid="true"]').or(dlg.getByRole("alert")).first()).toBeVisible();
    expect((await user.api.get("/api/auth/me")).status).toBe(200);
    await dlg.getByLabel("Your password").fill(user.password);
    await dlg.getByRole("button", { name: "Delete account" }).click();
    await expect(page).not.toHaveURL(/\/settings/, { timeout: 15_000 });
    expect((await user.api.get("/api/auth/me")).status).toBe(401);
    const [{ n }] = await sql(`SELECT count(*)::int AS n FROM "User" WHERE id = $1`, [user.id]);
    expect(n).toBe(0);
  });

  test("admin Sources: search by company and see why it failed (code, hint, last checks) @ui", async ({ page, context }) => {
    const admin = await createUser({ role: "ADMIN" });
    const a = api(admin.token);
    const g = ghBoard("why");
    await board("greenhouse", g.key, { jobs: jobs([1]), companyName: `Why QA ${g.key}` });
    const added = await addCompany(a, g.url);
    await board("greenhouse", g.key, { mode: "404" });
    await waitRun(a, await forceCheck(a, admin.id, added.source.id), 150_000);
    await addSession(context, admin.token);
    await page.goto("/admin?tab=sources");
    await page.getByLabel("Search by company").fill(`Why QA ${g.key}`);
    await expect(page.getByText(`Why QA ${g.key}`).first()).toBeVisible();
    await page.getByText(`Why QA ${g.key}`).first().click();
    await expect(page.getByText("not_found").first()).toBeVisible();
    await expect(page.getByText("Last 5 checks")).toBeVisible();
    await expect(page.getByText(/404/).first()).toBeVisible();
  });

  test("warm shared source: Check now right after joining skips 'checked recently' and still says nothing false @ui", async ({ page }) => {
    const g = ghBoard("warm");
    await board("greenhouse", g.key, { jobs: jobs([1, 2]) });
    const A = await createUser();
    await addCompany(api(A.token), g.url);
    const B = await createUser();
    const b = api(B.token);
    await addCompany(b, g.url);
    await b.post("/api/today/mark-seen", {});
    await page.context().addCookies([{ name: "cp_session", value: B.token, url: "http://localhost:3100", httpOnly: true, sameSite: "Lax" }]);
    await page.goto("/today");
    await page.getByRole("button", { name: "Check now" }).click();
    await expect(page.getByText(/Check finished/).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });
    // All pages were skipped as checked recently: the header still names a real check time.
    await expect(page.getByText(/^Checked \d/).first()).toBeVisible();
    await expect(page.getByText(/No new matching roles since yesterday\. Your 1 hiring page was checked/)).toBeVisible();
  });

  test("transient failure: day 1 is muted with Retry; the 3rd failing day becomes a full flag", async ({ page, user }) => {
    test.setTimeout(240_000);
    const g = ghBoard("mut");
    await board("greenhouse", g.key, { jobs: jobs([1]) });
    const added = await addCompany(user.api, g.url);
    await board("greenhouse", g.key, { mode: "500" });
    await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id), 150_000);
    let f = (await user.api.get("/api/today")).json.flags;
    expect(f.map((x) => [x.code, x.severity])).toEqual([["server_error", "muted"]]);
    expect(f[0].actions).toContain("retry");
    // Two earlier failing days.
    await sql(`UPDATE "CompanySource" SET "consecutiveFailures" = 2, "lastFailureDate" = '2000-01-01' WHERE id = $1`, [added.source.id]);
    await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id), 150_000);
    f = (await user.api.get("/api/today")).json.flags;
    expect(f.map((x) => [x.code, x.severity])).toEqual([["server_error", "flag"]]);
    await page.goto("/today");
    await expect(page.getByRole("button", { name: /Retry|Check again/ }).first()).toBeVisible();
  });

  test("admin pauses and resumes a source from the Sources tab @ui", async ({ page, context }) => {
    const admin = await createUser({ role: "ADMIN" });
    const a = api(admin.token);
    const g = ghBoard("apz");
    await board("greenhouse", g.key, { jobs: jobs([1]), companyName: `Pause QA ${g.key}` });
    const added = await addCompany(a, g.url);
    await addSession(context, admin.token);
    await page.goto("/admin?tab=sources");
    await page.getByLabel("Search by company").fill(`Pause QA ${g.key}`);
    await page.getByText(`Pause QA ${g.key}`).first().click();
    await page.getByRole("button", { name: "Pause" }).first().click();
    const confirm = page.getByRole("dialog").getByRole("button", { name: /Pause/ });
    if (await confirm.count()) await confirm.click();
    await expect.poll(async () => (await sql(`SELECT "adminPausedAt" IS NOT NULL AS p FROM "CompanySource" WHERE id = $1`, [added.source.id]))[0].p).toBe(true);
    await page.getByRole("button", { name: "Resume" }).first().click();
    const confirm2 = page.getByRole("dialog").getByRole("button", { name: /Resume/ });
    if (await confirm2.count()) await confirm2.click();
    await expect.poll(async () => (await sql(`SELECT "adminPausedAt" IS NOT NULL AS p FROM "CompanySource" WHERE id = $1`, [added.source.id]))[0].p).toBe(false);
  });

  test("Undo after removing a company from its page brings it and its jobs back @ui", async ({ page, user }) => {
    const g = ghBoard("und");
    await board("greenhouse", g.key, { jobs: jobs([1, 2]) });
    const added = await addCompany(user.api, g.url);
    await page.goto(`/companies/${added.company.id}`);
    await page.getByRole("button", { name: /Stop watching/ }).click();
    const confirm = page.getByRole("dialog").getByRole("button", { name: /Stop watching/ });
    if (await confirm.count()) await confirm.click();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => (await user.api.get("/api/companies")).json.companies.length).toBe(1);
    await expect.poll(async () => (await user.api.get("/api/jobs?tab=new")).json.counts.new).toBe(2);
  });

  test("a page last checked yesterday never gets today's all-clear @ui", async ({ page, user }) => {
    const g = ghBoard("yday");
    await board("greenhouse", g.key, { jobs: jobs([1]) });
    const added = await addCompany(user.api, g.url);
    await user.api.post("/api/today/mark-seen", {});
    const y = new Date(Date.now() - 26 * 3_600_000);
    const yDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(y);
    await sql(`UPDATE "SourceCheck" SET "createdAt" = $2 WHERE "sourceId" = $1`, [added.source.id, y]);
    await sql(`UPDATE "CheckRun" SET "localDate" = $2, "createdAt" = $3, "startedAt" = $3, "finishedAt" = $3 WHERE id = $1`, [added.firstCheckRunId, yDate, y]);
    await sql(`UPDATE "CompanySource" SET "lastCheckedAt" = $2, "lastOkAt" = $2 WHERE id = $1`, [added.source.id, y]);
    const t = (await user.api.get("/api/today")).json;
    expect(t.allSourcesOk).toBe(false);
    await page.goto("/today");
    await expect(page.getByText(/No new matching roles since yesterday/)).toHaveCount(0);
    await expect(page.getByText(/^Checked yesterday/).first()).toBeVisible();
  });

  test("Mark all seen also clears possible matches, and they stay findable in Jobs → New @ui", async ({ page, user }) => {
    const g = ghBoard("pos");
    await board("greenhouse", g.key, { jobs: [{ id: 1, title: "Software Engineer", location: "Remote (US)" }, { id: 2, title: "Software Developer", location: "Remote (US)" }] });
    await addCompany(user.api, g.url);
    await page.goto("/today");
    await expect(page.getByText("Possible matches (1)")).toBeVisible();
    await page.getByRole("button", { name: "Mark all seen" }).click();
    await expect(page.getByText(/Possible matches \(/)).toHaveCount(0);
    const rows = (await user.api.get("/api/jobs?tab=new")).json.jobs.map((j) => [j.posting.title, j.status, j.band]);
    expect(rows).toEqual([["Software Engineer", "SEEN", "strong"], ["Software Developer", "SEEN", "possible"]]);
  });
});
