// Companies (UX §9): add by link, probe errors, SmartRecruiters "Add anyway", already watching,
// a second hiring page, replace link, pause/remove, and flags with their actions.
import { test, expect, sql, board, jobs, addCompany, ghBoard, waitRun, forceCheck, qa9Workaround } from "./support/fixtures.mjs";

async function check(page, url) {
  await qa9Workaround(page);
  await page.goto("/companies/new");
  await page.getByLabel("Hiring page link").fill(url);
  await page.getByRole("button", { name: "Check this page" }).click();
}

test.describe("Companies @ui", () => {
  test("[QA-9] add by link: the probe finishes in the UI (work status casing)", async ({ page, user }) => {
    const b = ghBoard("co");
    await board("greenhouse", b.key, { jobs: jobs([1, 2]), companyName: "Casing QA Corp" });
    await page.goto("/companies/new");
    await page.getByLabel("Hiring page link").fill(b.url);
    await page.getByRole("button", { name: "Check this page" }).click();
    // The probe is DONE server-side within ~1 s; GET /api/work says "done", the client waits for "DONE".
    await expect(page.getByRole("button", { name: "Add Casing QA Corp" })).toBeVisible({ timeout: 20_000 });
  });

  test("(blocked by QA-9) add by link: probe card → Add → company page; its roles reach Jobs", async ({ page, user }) => {
    const b = ghBoard("co");
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3]), companyName: "Acme QA Corp" });
    await check(page, b.url);
    await expect(page.getByText("Acme QA Corp").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/3 open roles/)).toBeVisible();
    await expect(page.getByText(/Software Engineer 1/).first()).toBeVisible();
    await page.getByRole("button", { name: "Add Acme QA Corp" }).click();
    await expect(page).toHaveURL(/\/companies\/(?!new)[^/]+$/);
    await expect(page.getByRole("heading", { name: "Acme QA Corp", exact: true })).toBeVisible();
    await expect.poll(async () => (await user.api.get("/api/jobs?tab=new")).json.counts.new, { timeout: 30_000 }).toBe(3);
    await page.goto("/companies");
    await expect(page.getByText("Acme QA Corp")).toBeVisible();
  });

  test("(blocked by QA-9) probe errors name the fix and offer a way on: blocked address, unsupported platform", async ({ page, user }) => {
    await check(page, "http://10.0.0.1/careers");
    await expect(page.getByText("That address can't be checked. Use a public https:// link.").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: /Check another link|Try again|Edit|Dismiss/ }).first()).toBeVisible();
    // Source-flag actions ("Remove for me", "Edit link") make no sense before anything was added.
    await expect(page.getByRole("button", { name: /Remove for me/ })).toHaveCount(0);
    await check(page, "https://acme.wd5.myworkdayjobs.com/External");
    await expect(page.getByText(/uses Workday, which CareerPlans can't read yet/).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: /Check another link|Try again|Dismiss/ }).first()).toBeVisible();
  });

  test("(blocked by QA-9) SmartRecruiters with no roles: the exact copy and 'Add anyway' adds it", async ({ page, user }) => {
    const id = `QaSr${Date.now().toString(36)}`;
    await check(page, `https://jobs.smartrecruiters.com/${id}`);
    await expect(page.getByText(`We found no open roles for "${id}". Check the company name in the link.`).first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Add anyway" }).first().click();
    await expect(page).toHaveURL(/\/companies\/(?!new)[^/]+$/);
    const list = (await user.api.get("/api/companies")).json.companies;
    expect(list).toHaveLength(1);
  });

  test("(blocked by QA-9) already watching: 'You're already watching {name}.' with Open", async ({ page, user }) => {
    const b = ghBoard("co");
    await board("greenhouse", b.key, { jobs: jobs([1]), companyName: "Dup QA Inc" });
    await addCompany(user.api, b.url);
    await check(page, b.url);
    await page.getByRole("button", { name: /Add Dup QA Inc/ }).click({ timeout: 30_000 });
    await expect(page.getByText(/You're already watching Dup QA Inc/).first()).toBeVisible();
    await page.getByRole("link", { name: "Open" }).or(page.getByRole("button", { name: "Open" })).first().click();
    await expect(page).toHaveURL(/\/companies\/(?!new)[^/]+$/);
  });

  test("[QA-7] a second hiring page can be added to a company I watch", async ({ page, user }) => {
    const b = ghBoard("co");
    await board("greenhouse", b.key, { jobs: jobs([1]) });
    const added = await addCompany(user.api, b.url);
    await page.goto(`/companies/${added.company.id}`);
    await expect(page.getByRole("heading", { name: "Hiring pages" })).toBeVisible();
    // POST /api/companies/:id/sources exists (FE-11), but the UI offers no way to use it, and the
    // copy sends the user to "Add a company", which answers "already watching".
    await expect(page.getByRole("button", { name: /Add (another|a) hiring page/i }).or(page.getByRole("link", { name: /Add (another|a) hiring page/i }))).toBeVisible();
    // And it works end to end (R2-12).
    const second = ghBoard("co2");
    await board("greenhouse", second.key, { jobs: jobs([5]) });
    await page.getByRole("button", { name: /Add another hiring page/i }).or(page.getByRole("link", { name: /Add another hiring page/i })).first().click();
    await page.getByLabel("Another hiring page link").fill(second.url);
    await page.getByRole("button", { name: "Check this page" }).click();
    await page.getByRole("button", { name: "Add this hiring page" }).click({ timeout: 30_000 });
    await expect.poll(async () => (await user.api.get(`/api/companies/${added.company.id}`)).json.sources.length, { timeout: 30_000 }).toBe(2);
  });

  test("(blocked by QA-9) Edit link (replace): the new page is checked and statuses carry over", async ({ page, user }) => {
    const b = ghBoard("old");
    await board("greenhouse", b.key, { jobs: jobs([1, 2]) });
    const added = await addCompany(user.api, b.url);
    const j1 = (await user.api.get("/api/jobs?tab=new")).json.jobs.find((j) => j.posting.title === "Software Engineer 1");
    await user.api.patch(`/api/jobs/${j1.id}`, { status: "SAVED", notes: "keep me" });
    const nb = ghBoard("new");
    await board("greenhouse", nb.key, { jobs: [{ id: 77, title: "Software Engineer 1", location: "Remote (US)" }, { id: 78, title: "Software Engineer 9", location: "Remote (US)" }] });
    await qa9Workaround(page);
    await page.goto(`/companies/${added.company.id}`);
    await page.getByRole("button", { name: "Edit link" }).click();
    await page.getByLabel("New hiring page link").fill(nb.url);
    await page.getByRole("button", { name: "Check this page" }).click();
    await page.getByRole("button", { name: "Use this page" }).click({ timeout: 30_000 });
    await expect(page.getByText(/Link replaced/).first()).toBeVisible();
    await expect.poll(async () => {
      const saved = (await user.api.get("/api/jobs?tab=saved")).json.jobs;
      return saved.filter((j) => !j.posting.closedAt).map((j) => [j.posting.title, j.notes]);
    }, { timeout: 45_000 }).toContainEqual(["Software Engineer 1", "keep me"]);
  });

  test("Pause for me / Resume, and Remove with Undo", async ({ page, user }) => {
    const b = ghBoard("co");
    await board("greenhouse", b.key, { jobs: jobs([1]) });
    const added = await addCompany(user.api, b.url);
    await page.goto(`/companies/${added.company.id}`);
    await page.getByRole("button", { name: "Pause" }).click();
    await expect(page.getByText(/Paused for you/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Resume" })).toBeVisible();
    await page.getByRole("button", { name: "Resume" }).click();
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
    await page.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await page.reload();
    await expect(page.getByRole("button", { name: "Remove" })).toBeVisible();
    const [w] = await sql(`SELECT hidden FROM "SourceWatch" WHERE "userId" = $1 AND "sourceId" = $2`, [user.id, added.source.id]);
    expect(w.hidden).toBe(false);
  });

  test("pausing my only page: postings show 'No longer checked' (never 'Closed by company'), and come back after resume + check", async ({ page, user }) => {
    const b = ghBoard("co");
    await board("greenhouse", b.key, { jobs: jobs([1]) });
    const added = await addCompany(user.api, b.url);
    const j = (await user.api.get("/api/jobs?tab=new")).json.jobs[0];
    await user.api.patch(`/api/jobs/${j.id}`, { status: "APPLIED" });
    expect((await user.api.patch(`/api/sources/${added.source.id}/watch`, { paused: true })).status).toBe(200);
    const after = (await user.api.get(`/api/jobs/${j.id}`)).json.job;
    expect(after.posting.closedReason).toBe("SOURCE_INACTIVE");
    await page.goto("/jobs?tab=applied");
    await expect(page.getByText("No longer checked")).toBeVisible();
    await expect(page.getByText(/Closed by company/)).toHaveCount(0);
    await user.api.patch(`/api/sources/${added.source.id}/watch`, { paused: false });
    await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id));
    const back = (await user.api.get(`/api/jobs/${j.id}`)).json.job;
    expect(back.posting.closedAt).toBeNull();
    expect(back.status).toBe("APPLIED");
  });

  test("a broken link shows its flag on the company page with actions", async ({ page, user }) => {
    const b = ghBoard("co");
    await board("greenhouse", b.key, { jobs: jobs([1, 2]) });
    const added = await addCompany(user.api, b.url);
    await board("greenhouse", b.key, { mode: "404" });
    await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id), 150_000);
    await page.goto(`/companies/${added.company.id}`);
    await expect(page.getByText("Link broken: this hiring page no longer exists.").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit link" }).first()).toBeVisible();
    await page.goto("/companies");
    await page.getByRole("tab", { name: /Needs attention/ }).click();
    await expect(page.getByText(added.company.name)).toBeVisible();
  });
});
