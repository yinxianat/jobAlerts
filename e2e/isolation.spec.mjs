// Two users watching the same company: per-user actions affect only the caller, and one user
// can't read or change another's matches, work items or check runs (Brief v1 changes 3–6, 15, 24).
import { test, expect, sql, board, jobs, api, createUser, addCompany, ghBoard, waitRun, forceCheck, probe } from "./support/fixtures.mjs";

async function twoUsersOneBoard(n = 3) {
  const b = ghBoard("iso");
  await board("greenhouse", b.key, { jobs: jobs(Array.from({ length: n }, (_, i) => i + 1)) });
  const A = await createUser();
  const B = await createUser();
  A.api = api(A.token);
  B.api = api(B.token);
  const a = await addCompany(A.api, b.url);
  const bb = await addCompany(B.api, b.url);
  return { b, A, B, a, bb, sourceId: a.source.id, companyId: a.company.id };
}

const newCount = async (u) => (await u.api.get("/api/jobs?tab=new")).json.counts.new;

test.describe("isolation between two users", () => {
  test("both users share one company and one source (dedupe by source)", async () => {
    const { a, bb } = await twoUsersOneBoard();
    expect(bb.company.id).toBe(a.company.id);
    expect(bb.source.id).toBe(a.source.id);
  });

  test("A pausing the source doesn't stop B's checks or close anything", async () => {
    const { A, B, sourceId } = await twoUsersOneBoard();
    expect((await A.api.patch(`/api/sources/${sourceId}/watch`, { paused: true })).status).toBe(200);
    const [src] = await sql(`SELECT status FROM "CompanySource" WHERE id = $1`, [sourceId]);
    expect(src.status).not.toBe("INACTIVE");
    const [{ n }] = await sql(`SELECT count(*)::int AS n FROM "JobPosting" WHERE "sourceId" = $1 AND "closedAt" IS NULL`, [sourceId]);
    expect(n).toBe(3);
    expect(await newCount(B)).toBe(3);
    const tb = (await B.api.get("/api/today")).json;
    expect(tb.sourceSummary.total).toBe(1);
    const ta = (await A.api.get("/api/today")).json;
    expect(ta.sourceSummary.total).toBe(0);
  });

  test("A removing the company leaves B's company, jobs and Today untouched", async () => {
    const { A, B, companyId } = await twoUsersOneBoard();
    expect((await A.api.del(`/api/companies/${companyId}/watch`)).status).toBe(200);
    expect((await A.api.get(`/api/companies/${companyId}`)).status).toBe(404);
    expect((await B.api.get(`/api/companies/${companyId}`)).status).toBe(200);
    expect(await newCount(B)).toBe(3);
    expect((await B.api.get("/api/today")).json.newMatches[0].jobs).toHaveLength(3);
  });

  test("A's 'Hide these for me' and 'Dismiss for today' don't hide anything for B", async () => {
    const { b, A, B, sourceId } = await twoUsersOneBoard(5);
    await board("greenhouse", b.key, { jobs: [] });
    await waitRun(A.api, await forceCheck(A.api, A.id, sourceId));
    expect((await B.api.get("/api/today")).json.flags.map((f) => f.code)).toEqual(["suspicious_drop"]);
    const hide = await A.api.post(`/api/sources/${sourceId}/accept-drop`, {});
    expect(hide.status, hide.text).toBe(200);
    expect(hide.json.mode).toBe("hidden_for_me");
    expect(await newCount(A)).toBe(0);
    expect(await newCount(B)).toBe(5);
    expect((await A.api.get("/api/today")).json.flags).toHaveLength(0);
    expect((await B.api.get("/api/today")).json.flags.map((f) => f.code)).toEqual(["suspicious_drop"]);
    // And the shared postings stay open.
    const [{ n }] = await sql(`SELECT count(*)::int AS n FROM "JobPosting" WHERE "sourceId" = $1 AND "closedAt" IS NULL`, [sourceId]);
    expect(n).toBe(5);
  });

  test("A's status change and notes are A's only", async () => {
    const { A, B } = await twoUsersOneBoard();
    const aJob = (await A.api.get("/api/jobs?tab=new")).json.jobs[0];
    expect((await A.api.patch(`/api/jobs/${aJob.id}`, { status: "SAVED", note: "A's private note", notes: "A notes" })).status).toBe(200);
    const bJobs = (await B.api.get("/api/jobs?tab=new")).json.jobs;
    const same = bJobs.find((j) => j.posting.id === aJob.posting.id);
    expect(same.status).toBe("NEW");
    expect(same.notes ?? null).toBeNull();
  });

  test("B can't read or change A's match, check run or work item", async () => {
    const { A, B, a } = await twoUsersOneBoard();
    const aJob = (await A.api.get("/api/jobs?tab=new")).json.jobs[0];
    expect((await B.api.get(`/api/jobs/${aJob.id}`)).status).toBe(404);
    expect((await B.api.patch(`/api/jobs/${aJob.id}`, { status: "DISMISSED" })).status).toBe(404);
    expect((await A.api.get(`/api/jobs/${aJob.id}`)).json.job.status).toBe("NEW");
    expect((await B.api.get(`/api/check-runs/${a.firstCheckRunId}`)).status).toBe(404);
    expect((await B.api.get(`/api/work/${a.probe.id}`)).status).toBe(404);
    expect((await B.api.post(`/api/work/${a.probe.id}/cancel`, {})).status).toBe(404);
    // mark-seen with A's ids from B's session does nothing to A.
    await B.api.post("/api/today/mark-seen", { matchIds: [aJob.id] });
    expect((await A.api.get(`/api/jobs/${aJob.id}`)).json.job.status).toBe("NEW");
    // B can't add a company from A's probe (SEC-2).
    const steal = await B.api.post("/api/companies", { probeWorkItemId: a.probe.id });
    expect(steal.status).toBeGreaterThanOrEqual(400);
  });

  test("a third user who doesn't watch the company gets 404 on it and its sources", async () => {
    const { companyId, sourceId } = await twoUsersOneBoard();
    const C = await createUser();
    const c = api(C.token);
    expect((await c.get(`/api/companies/${companyId}`)).status).toBe(404);
    expect((await c.get(`/api/companies/${companyId}/postings`)).status).toBe(404);
    expect((await c.patch(`/api/sources/${sourceId}/watch`, { paused: true })).status).toBe(404);
    expect((await c.del(`/api/sources/${sourceId}/watch`)).status).toBe(404);
    expect((await c.post(`/api/sources/${sourceId}/retry`, {})).status).toBe(404);
    expect((await c.post(`/api/sources/${sourceId}/accept-drop`, {})).status).toBe(404);
    expect((await c.post(`/api/sources/${sourceId}/dismiss-flag`, {})).status).toBe(404);
    expect((await c.post(`/api/check-runs`, { companyId })).status).toBeGreaterThanOrEqual(400);
  });

  test("a non-admin can't reach admin routes", async () => {
    const C = await createUser();
    const c = api(C.token);
    for (const p of ["/api/admin/overview", "/api/admin/users", "/api/admin/sources", "/api/admin/check-runs", "/api/admin/work", "/api/admin/logs", "/api/admin/settings"]) {
      expect((await c.get(p)).status, p).toBe(403);
    }
    expect((await c.patch("/api/admin/settings", { registrationOpen: false })).status).toBe(403);
  });
});
