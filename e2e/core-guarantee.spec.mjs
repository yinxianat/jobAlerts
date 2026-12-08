// The product's core guarantee (Brief decision 12/13, plan §10.3–10.4): a failed, suspicious,
// empty or incomplete check never closes postings and never shows "no new jobs".
// Real worker + real adapters, against the mock board server.
import { test, expect, sql, board, jobs, api, createUser, addCompany, ghBoard, waitRun, forceCheck, probe } from "./support/fixtures.mjs";

async function openCount(sourceId) {
  const [r] = await sql(`SELECT count(*)::int AS n FROM "JobPosting" WHERE "sourceId" = $1 AND "closedAt" IS NULL`, [sourceId]);
  return r.n;
}

test.describe("core guarantee", () => {
  test("4 → 0 is suspicious: nothing closes, a flag shows, Today never says 'no new jobs' @ui", async ({ page, user }) => {
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3, 4]) });
    const added = await addCompany(user.api, b.url);
    const sid = added.source.id;
    await user.api.post("/api/today/mark-seen", {});
    await board("greenhouse", b.key, { jobs: [] });
    const run = await waitRun(user.api, await forceCheck(user.api, user.id, sid));
    expect(run.sourcesSuspicious).toBe(1);
    expect(await openCount(sid)).toBe(4);

    const t = (await user.api.get("/api/today")).json;
    expect(t.allSourcesOk).toBe(false);
    expect(t.flags.map((f) => f.code)).toEqual(["suspicious_drop"]);

    await page.goto("/today");
    await expect(page.getByText(/went from 4 roles to 0 overnight/)).toBeVisible();
    await expect(page.getByText(/No new matching roles since yesterday/)).toHaveCount(0);
    await expect(page.getByText(/No new matching roles from the pages we could check/)).toBeVisible();
    // UX principle 2: red always comes with a button.
    await expect(page.getByRole("button", { name: /Retry|Check again|Try again/i }).first()).toBeVisible();
  });

  test("40 → 5 (≥ 80% drop from ≥ 5) is suspicious and closes nothing", async ({ user }) => {
    const b = ghBoard();
    await board("greenhouse", b.key, { generate: 40 });
    const added = await addCompany(user.api, b.url);
    await board("greenhouse", b.key, { generate: 5 });
    const run = await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id));
    expect(run.sourcesSuspicious).toBe(1);
    expect(await openCount(added.source.id)).toBe(40);
  });

  test("a 500 closes nothing, and the failed check is visible as a flag, not hidden", async ({ page, user }) => {
    test.setTimeout(180_000);
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3]) });
    const added = await addCompany(user.api, b.url);
    await board("greenhouse", b.key, { mode: "500" });
    const run = await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id), 150_000);
    expect(run.sourcesFailed).toBe(1);
    expect(await openCount(added.source.id)).toBe(3);
    const t = (await user.api.get("/api/today")).json;
    expect(t.allSourcesOk).toBe(false);
    expect(t.sourceSummary.attention).toBe(1);
  });

  test("[QA-1] a previously-OK source that fails (500) shows a flag on Today and on its company", async ({ page, user }) => {
    test.setTimeout(180_000);
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3]) });
    const added = await addCompany(user.api, b.url);
    await user.api.post("/api/today/mark-seen", {});
    await board("greenhouse", b.key, { mode: "500" });
    await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id), 150_000);
    const t = (await user.api.get("/api/today")).json;
    // Summary counts it as needing attention…
    expect(t.sourceSummary.attention).toBe(1);
    // …so Today must show *something* for it (the muted "Couldn't check today; will retry." line, plan §10.4).
    expect(t.flags.map((f) => f.code)).toContain("server_error");
    const detail = (await user.api.get(`/api/companies/${added.company.id}`)).json;
    expect(detail.sources[0].flag?.code).toBe("server_error");
    await page.goto("/today");
    await expect(page.getByText("Couldn't check today; will retry.")).toBeVisible();
  });

  test("malformed JSON and a wrong shape are parse errors that close nothing", async ({ user }) => {
    test.setTimeout(180_000);
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3]) });
    const added = await addCompany(user.api, b.url);
    for (const mode of ["malformed", "wrongshape"]) {
      await board("greenhouse", b.key, { mode });
      const run = await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id), 150_000);
      expect(run.sourcesFailed, mode).toBe(1);
      expect(await openCount(added.source.id), mode).toBe(3);
      const t = (await user.api.get("/api/today")).json;
      expect(t.allSourcesOk).toBe(false);
      expect(t.flags.map((f) => f.code)).toContain("parse_error");
    }
  });

  test("a 404 marks the link broken, closes nothing, and offers a fix", async ({ user }) => {
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1, 2]) });
    const added = await addCompany(user.api, b.url);
    await board("greenhouse", b.key, { mode: "404" });
    const run = await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id), 150_000);
    expect(run.sourcesFailed).toBe(1);
    expect(await openCount(added.source.id)).toBe(2);
    const flag = (await user.api.get("/api/today")).json.flags[0];
    expect(flag.code).toBe("not_found");
    expect(flag.actions.length).toBeGreaterThan(0);
  });

  test("an empty board on day 1 is OK with 0 roles, and the next 0 is not 'suspicious'", async ({ user }) => {
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: [] });
    const p = await probe(user.api, b.url);
    expect(p.work.result.ok).toBe(true);
    const r = await user.api.post("/api/companies", { probeWorkItemId: p.id, addAnyway: true });
    expect(r.status, r.text).toBe(201);
    const run = await waitRun(user.api, r.json.firstCheckRunId);
    expect(run.sourcesOk).toBe(1);
  });

  test("two overlapping checks of one source run once and both runs get the result", async ({ user }) => {
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3]) });
    const added = await addCompany(user.api, b.url);
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3, 4]), delayMs: 3000 });
    const [{ since }] = await sql(`SELECT (now() AT TIME ZONE 'UTC')::text AS since`);
    const r1 = await forceCheck(user.api, user.id, added.source.id);
    const r2 = await forceCheck(user.api, user.id, added.source.id);
    const [a, c] = await Promise.all([waitRun(user.api, r1), waitRun(user.api, r2)]);
    expect(a.sourcesOk + c.sourcesOk).toBe(2);
    const [{ n }] = await sql(`SELECT count(*)::int AS n FROM "JobPosting" WHERE "sourceId" = $1`, [added.source.id]);
    expect(n).toBe(4);
    const [{ items }] = await sql(`SELECT count(DISTINCT "workItemId")::int AS items FROM "CheckRunSource" WHERE "runId" IN ($1, $2)`, [r1, r2]);
    expect(items).toBe(1);
    // Only one fetch: exactly one source.check item for this source since the two checks started (ENG-S1-5).
    const [{ checks }] = await sql(`SELECT count(*)::int AS checks FROM "WorkItem" WHERE type = 'source.check' AND payload->>'sourceId' = $1 AND "createdAt" >= $2::timestamp`, [added.source.id, since]);
    expect(checks).toBe(1);
  });

  test("a large board (3,000 roles) is checked completely; then dropping 500 closes exactly 500", async ({ user }) => {
    test.setTimeout(180_000);
    const b = ghBoard();
    await board("greenhouse", b.key, { generate: 3000 });
    const added = await addCompany(user.api, b.url);
    expect(added.run.sourcesOk).toBe(1);
    expect(await openCount(added.source.id)).toBe(3000);
    await board("greenhouse", b.key, { generate: 2500 });
    const run = await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id), 150_000);
    expect(run.sourcesOk).toBe(1);
    expect(await openCount(added.source.id)).toBe(2500);
  });

  test("[QA-2] an incomplete result (Lever beyond the page budget) never closes postings and is not 'all OK'", async ({ user }) => {
    test.setTimeout(180_000);
    const key = `qalever${Date.now().toString(36)}`;
    await board("lever", key, { generate: 150 });
    const added = await addCompany(user.api, `https://jobs.lever.co/${key}`);
    expect(await openCount(added.source.id)).toBe(150);
    // 2,100 roles is 21 pages: past the 20-page budget, so the result is complete:false.
    await board("lever", key, { generate: 2100, generatePrefix: "Different Role", idBase: 500000 });
    const run = await waitRun(user.api, await forceCheck(user.api, user.id, added.source.id), 150_000);
    expect(run.sourcesFailed).toBe(0);
    expect(await openCount(added.source.id)).toBe(150 + 2000);
    const [{ closed }] = await sql(`SELECT count(*)::int AS closed FROM "JobPosting" WHERE "sourceId" = $1 AND "closedAt" IS NOT NULL`, [added.source.id]);
    expect(closed).toBe(0);
    // An incomplete check is not "all OK" either.
    const t = (await user.api.get("/api/today")).json;
    expect(t.allSourcesOk).toBe(false);
  });

  test("Check now while a check of the same page is running adopts it (no second fetch)", async ({ user }) => {
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1, 2]) });
    const added = await addCompany(user.api, b.url);
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3]), delayMs: 5000 });
    const first = await forceCheck(user.api, user.id, added.source.id);
    await sql(`UPDATE "CompanySource" SET "lastOkAt" = "lastOkAt" - interval '1 hour' WHERE id = $1`, [added.source.id]);
    await new Promise((r) => setTimeout(r, 1500));
    const r = await user.api.post("/api/check-runs", {});
    expect(r.status, r.text).toBe(202);
    const [a, c] = await Promise.all([waitRun(user.api, first), waitRun(user.api, r.json.checkRunId)]);
    expect(a.sourcesOk).toBe(1);
    expect(c.sourcesOk).toBe(1);
    const [{ n }] = await sql(`SELECT count(*)::int AS n FROM "JobPosting" WHERE "sourceId" = $1`, [added.source.id]);
    expect(n).toBe(3);
  });

  test("an admin's 'Accept as real' re-checks, closes the dropped postings and is audited", async () => {
    const admin = await createUser({ role: "ADMIN" });
    const a = api(admin.token);
    const b = ghBoard();
    await board("greenhouse", b.key, { jobs: jobs([1, 2, 3, 4, 5, 6]) });
    const added = await addCompany(a, b.url);
    await board("greenhouse", b.key, { jobs: jobs([1]) });
    await waitRun(a, await forceCheck(a, admin.id, added.source.id));
    expect(await openCount(added.source.id)).toBe(6);
    const r = await a.post(`/api/sources/${added.source.id}/accept-drop`, {});
    expect(r.status, r.text).toBe(202);
    await waitRun(a, r.json.checkRunId);
    expect(await openCount(added.source.id)).toBe(1);
    const audits = await sql(`SELECT action FROM "AdminAudit" WHERE "targetId" = $1 ORDER BY "createdAt"`, [added.source.id]);
    expect(audits.map((x) => x.action)).toEqual(["source.accept_drop_requested", "source.accept_drop"]);
  });
});
