// Jobs (UX §8): tab counts, status changes with back-dating and notes, the timeline, closed
// badges, NEW→SEEN on open, Save/Dismiss with undo. Plus freshness as the user sees it.
import { test, expect, sql, board, jobs, addCompany, ghBoard, waitRun, forceCheck } from "./support/fixtures.mjs";

async function companyWith(user, ids, extra) {
  const b = ghBoard("job");
  await board("greenhouse", b.key, { jobs: jobs(ids, extra) });
  const added = await addCompany(user.api, b.url);
  return { b, added, sourceId: added.source.id };
}

test.describe("Jobs @ui", () => {
  test("(affected by QA-6) tab counts; opening a NEW job marks it SEEN; status with a back-dated day and a note writes the timeline", async ({ page, user }) => {
    await companyWith(user, [1, 2, 3]);
    await page.goto("/jobs");
    await expect(page.getByRole("tab", { name: /New\s*3/ })).toBeVisible();
    await page.getByRole("link", { name: "Software Engineer 1", exact: true }).first().click();
    await expect(page).toHaveURL(/\/jobs\/[^/]+$/);
    const matchId = page.url().split("/").pop();
    await expect.poll(async () => (await user.api.get(`/api/jobs/${matchId}`)).json.job.status).toBe("SEEN");

    await expect(page.getByText("Seen", { exact: true }).first()).toBeVisible();
    await page.getByRole("radio", { name: "Applied" }).click();
    await page.getByLabel(/Applied on/).fill("2026-11-20");
    await page.getByLabel("Note (optional)").fill("Referred by a friend");
    await page.getByRole("button", { name: /^(Move to|Add note)/ }).click();
    await expect(page.getByText("Referred by a friend")).toBeVisible();
    // Orchestrator (round 2): the note renders before the save commits, so wait for the server, not the text.
    await expect(page.getByText("Moved to Applied.").first()).toBeVisible();
    await expect.poll(async () => (await user.api.get(`/api/jobs/${matchId}`)).json.job.status).toBe("APPLIED");
    const j = (await user.api.get(`/api/jobs/${matchId}`)).json;
    expect(j.job.status).toBe("APPLIED");
    const ev = j.events.find((e) => e.to === "APPLIED");
    expect(ev, JSON.stringify(j.events)).toBeTruthy();
    expect(new Date(ev.at).toISOString().slice(0, 10)).toBe("2026-11-20");
    // A future date is refused.
    await page.getByRole("radio", { name: "Interviewing" }).click();
    await page.getByLabel(/on…/).fill("2099-01-01");
    await page.getByRole("button", { name: /^(Move to|Add note)/ }).click();
    await expect(page.getByText(/Pick today or an earlier date/).first()).toBeVisible();

    await page.goto("/jobs");
    await expect(page.getByRole("tab", { name: /New\s*2/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Applied\s*1/ })).toBeVisible();
  });

  test("Save and Dismiss from the list, with Undo (SEEN jobs)", async ({ page, user }) => {
    await companyWith(user, [1, 2]);
    await user.api.post("/api/today/mark-seen", {});
    await page.goto("/jobs");
    await page.getByRole("button", { name: "Dismiss Software Engineer 1" }).click();
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("link", { name: "Software Engineer 1", exact: true })).toBeVisible();
    await expect.poll(async () => (await user.api.get("/api/jobs?tab=new")).json.counts.new).toBe(2);
    await page.getByRole("button", { name: "Save Software Engineer 2" }).click();
    await expect.poll(async () => (await user.api.get("/api/jobs?tab=saved")).json.counts.saved).toBe(1);
  });

  test("freshness: a removed posting closes only after an OK check, shows 'Closed by company', and reopens when it reappears", async ({ page, user }) => {
    const { b, sourceId } = await companyWith(user, [1, 2, 3]);
    const list = (await user.api.get("/api/jobs?tab=new")).json.jobs;
    const saved = list.find((m) => m.posting.title === "Software Engineer 2");
    await user.api.patch(`/api/jobs/${saved.id}`, { status: "SAVED" });

    // A failing check first: nothing closes.
    await board("greenhouse", b.key, { mode: "malformed" });
    await waitRun(user.api, await forceCheck(user.api, user.id, sourceId), 150_000);
    expect((await user.api.get(`/api/jobs/${saved.id}`)).json.job.posting.closedAt).toBeNull();

    // An OK check without job 2 closes it. Job 1 is edited (not "new"), job 4 is new.
    await board("greenhouse", b.key, { jobs: [{ id: 1, title: "Software Engineer 1", location: "Remote (US)", content: "edited body" }, ...jobs([3, 4])] });
    const run = await waitRun(user.api, await forceCheck(user.api, user.id, sourceId));
    expect(run.newPostings).toBe(1);
    expect(run.myNewMatches).toBe(1);
    await page.goto("/jobs?tab=saved");
    await expect(page.getByText(/Closed by company · /)).toBeVisible();
    await page.getByRole("link", { name: "Software Engineer 2", exact: true }).click();
    await expect(page.getByText(/This posting was taken down on .*The link may no longer work\./)).toBeVisible();

    // It reappears → open again, keeps its status.
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3, 4]) });
    await waitRun(user.api, await forceCheck(user.api, user.id, sourceId));
    const back = (await user.api.get(`/api/jobs/${saved.id}`)).json.job;
    expect(back.posting.closedAt).toBeNull();
    expect(back.status).toBe("SAVED");
  });

  test("[QA-4] borderline matches (score 40–59) are marked 'Possible match', sort after strong ones and stay out of Today's count (R2-8)", async ({ page, user }) => {
    // Profile title "Software Engineer": "Software Engineer" scores 68 (strong); "Software Developer" 53 (possible).
    await companyWith(user, [1, 2], { title: (id) => (id === 1 ? "Software Developer" : "Software Engineer") });
    const rows = (await user.api.get("/api/jobs?tab=new&sort=score")).json.jobs.map((j) => ({ t: j.posting.title, s: j.score, band: j.band }));
    // Phase 2 F6 (V1-25): AI may re-judge a borderline match, but never out of the possible band unless the
    // rule score is >= 50 AND fit >= 75. The rule scores themselves are unchanged (68 strong, 53 possible).
    expect(rows.map(({ t, band }) => ({ t, band })), JSON.stringify(rows)).toEqual([
      { t: "Software Engineer", band: "strong" },
      { t: "Software Developer", band: "possible" },
    ]);
    expect(rows[0].s).toBe(68);
    expect(rows[1].s).toBeGreaterThanOrEqual(40);
    expect(rows[1].s).toBeLessThanOrEqual(59);
    const ruleScores = await sql(`SELECT p."title", m."ruleScore" FROM "JobMatch" m JOIN "JobPosting" p ON p."id" = m."postingId" JOIN "User" u ON u."id" = m."userId" WHERE u."id" = $1 ORDER BY p."title"`, [user.id]);
    expect(ruleScores.map((r) => [r.title, r.ruleScore])).toEqual([["Software Developer", 53], ["Software Engineer", 68]]);
    const newestFirst = (await user.api.get("/api/jobs?tab=new")).json.jobs.map((j) => j.band);
    expect(newestFirst).toEqual(["strong", "possible"]);
    const today = (await user.api.get("/api/today")).json;
    const todayStrong = (today.newMatches ?? []).flatMap((g) => g.jobs).map((j) => j.posting.title);
    expect(todayStrong).toEqual(["Software Engineer"]);
    await page.goto("/jobs");
    const possibleRow = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Software Developer", exact: true }) });
    await expect(possibleRow.getByText("Possible match")).toBeVisible();
    const strongRow = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Software Engineer", exact: true }) });
    await expect(strongRow.getByText("Possible match")).toHaveCount(0);
  });

  test("[QA-5] Undo after Save/Dismiss from the New tab restores the job", async ({ page, user }) => {
    await companyWith(user, [1, 2]);
    await page.goto("/jobs");
    await page.getByRole("button", { name: "Dismiss Software Engineer 1" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    // The undo PATCH sends the previous status (NEW), which the API refuses with 400, silently.
    await expect.poll(async () => (await user.api.get("/api/jobs?tab=new")).json.counts.new).toBe(2);
    await expect(page.getByRole("link", { name: "Software Engineer 1", exact: true })).toBeVisible();
  });

  test("[QA-6] a status picked while the 'mark seen' request is in flight is not wiped", async ({ page, user }) => {
    await companyWith(user, [1]);
    await page.route("**/api/jobs/*", async (r) => {
      if (r.request().method() === "PATCH" && r.request().postData()?.includes('"SEEN"')) {
        await new Promise((res) => setTimeout(res, 2500));
      }
      await r.continue();
    });
    await page.goto("/jobs");
    await page.getByRole("link", { name: "Software Engineer 1", exact: true }).click();
    await page.getByRole("radio", { name: "Applied" }).click();
    await page.getByLabel("Note (optional)").fill("Typed before the page settled");
    await page.waitForTimeout(3500);
    await expect(page.getByRole("radio", { name: "Applied" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByLabel("Note (optional)")).toHaveValue("Typed before the page settled");
  });

  test("[QA-8] match reasons read cleanly (no 'Remote (Remote (US))')", async ({ user }) => {
    await companyWith(user, [1]);
    const j = (await user.api.get("/api/jobs?tab=new")).json.jobs[0];
    const texts = j.reasons.map((r) => r.text);
    expect(texts.join(" · ")).not.toMatch(/Remote \(Remote/);
  });

  test("a job id that isn't yours or doesn't exist shows a clear message and a way back", async ({ page, user }) => {
    await page.goto("/jobs/does-not-exist");
    await expect(page.getByText(/couldn't load this job|can't find that/i).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Go back" })).toBeVisible();
  });

  test("saving a status when the server fails shows the error and Try again", async ({ page, user }) => {
    await companyWith(user, [1]);
    await page.goto("/jobs");
    await page.getByRole("link", { name: "Software Engineer 1", exact: true }).first().click();
    await page.route("**/api/jobs/*", (r) => (r.request().method() === "PATCH" ? r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "server_error", message: "Something went wrong on our side." }) }) : r.continue()));
    await page.getByRole("radio", { name: "Saved" }).click();
    await page.getByRole("button", { name: /^(Move to|Add note)/ }).click();
    await expect(page.getByRole("alert").filter({ hasText: /went wrong|couldn't save/i }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" }).first()).toBeVisible();
  });
});
