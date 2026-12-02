// The diff engine and the core guarantee (plan §10.3, Brief v1 changes 5, 12, 26, 29) on the real test DB.
import { beforeEach, describe, expect, it } from "vitest";
import { checkSource, judgeResult } from "#lib/sources/runner.js";
import { planDiff } from "#lib/sources/diff.js";
import { ghFetcher, ghJob, makeSource, makeUser, prisma, resetDb } from "./support/db.js";

const jobs = (...ids) => ids.map((id) => ghJob(id));
const postings = (sourceId) => prisma.jobPosting.findMany({ where: { sourceId }, orderBy: { externalId: "asc" } });
const open = async (sourceId) => (await postings(sourceId)).filter((p) => !p.closedAt).map((p) => p.externalId).sort();

beforeEach(resetDb);

describe("judgeResult (pure)", () => {
  it.each([
    [null, 0, "OK"], [0, 0, "OK"], [1, 0, "SUSPICIOUS"], [4, 0, "SUSPICIOUS"], [3, 1, "OK"], [4, 1, "OK"],
    [5, 1, "SUSPICIOUS"], [5, 2, "OK"], [40, 8, "SUSPICIOUS"], [40, 9, "OK"], [40, 0, "SUSPICIOUS"], [100, 100, "OK"], [10, 50, "OK"],
  ])("prev %s → %s jobs is %s", (prev, count, verdict) => {
    expect(judgeResult(prev, { jobs: Array(count).fill({}) })).toBe(verdict);
  });
});

describe("planDiff (pure)", () => {
  it("splits inserts, touches, edits and reopens", () => {
    const existing = [
      { id: "p1", externalId: "1", contentHash: "x", closedAt: null },
      { id: "p2", externalId: "2", contentHash: "will-differ", closedAt: null },
      { id: "p3", externalId: "3", contentHash: "y", closedAt: new Date() },
    ];
    const norm = (id, title) => ({ externalId: id, title, url: "https://x/", locationText: null, descriptionText: null });
    const plan = planDiff(existing, [norm("2", "B"), norm("3", "C"), norm("4", "D")]);
    expect(plan.inserts.map((r) => r.externalId)).toEqual(["4"]);
    expect(plan.updates.map((r) => r.id).sort()).toEqual(["p2", "p3"]);
    expect(plan.reopened).toEqual(["p3"]);
    expect(plan.touches).toEqual([]);
  });
});

describe("checkSource diff", () => {
  it("new → edited → closed → reopened, with lastJobCount from complete OK checks", async () => {
    const { source } = await makeSource();
    let r = await checkSource(source.id, { fetcher: ghFetcher(jobs(1, 2, 3)) });
    expect(r).toMatchObject({ outcome: "OK", newCount: 3, closedCount: 0 });
    expect(r.matchPostingIds).toHaveLength(3);
    let s = await prisma.companySource.findUnique({ where: { id: source.id } });
    expect(s).toMatchObject({ status: "OK", lastJobCount: 3, consecutiveFailures: 0 });
    expect(s.lastOkAt).toBeInstanceOf(Date);

    const edited = jobs(1, 2, 3);
    edited[1].title = "Senior Software Engineer";
    r = await checkSource(source.id, { fetcher: ghFetcher(edited) });
    expect(r).toMatchObject({ outcome: "OK", newCount: 0, closedCount: 0 });
    expect(r.matchPostingIds).toHaveLength(1);
    expect((await postings(source.id)).find((p) => p.externalId === "2").title).toBe("Senior Software Engineer");

    r = await checkSource(source.id, { fetcher: ghFetcher(jobs(1, 3)) });
    expect(r).toMatchObject({ outcome: "OK", closedCount: 1 });
    const closed = (await postings(source.id)).find((p) => p.externalId === "2");
    expect(closed.closedAt).toBeInstanceOf(Date);
    expect(closed.closedReason).toBe("COMPANY");

    r = await checkSource(source.id, { fetcher: ghFetcher(jobs(1, 2, 3)) });
    expect(r).toMatchObject({ outcome: "OK", newCount: 0, closedCount: 0 });
    const back = (await postings(source.id)).find((p) => p.externalId === "2");
    expect(back.closedAt).toBeNull();
    expect(back.closedReason).toBeNull();
    expect(r.matchPostingIds).toContain(back.id);
  });

  it("incomplete Lever page run (page budget) closes nothing and keeps lastJobCount", async () => {
    const { source } = await makeSource({ platform: "LEVER", platformKey: "lev1", url: "https://jobs.lever.co/lev1" });
    const lever = (n, offset = 0) => Array.from({ length: n }, (_, i) => ({ id: `L${offset + i}`, text: `Data Engineer ${offset + i}`, hostedUrl: `https://jobs.lever.co/lev1/L${offset + i}`, categories: { location: "Remote" } }));
    const res = (body) => ({ status: 200, url: "https://api.lever.co/", headers: {}, text: JSON.stringify(body) });
    await checkSource(source.id, { fetcher: async (url) => res(new URL(url).searchParams.get("skip") === "0" ? lever(50) : []) });
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).lastJobCount).toBe(50);
    // 21 full pages: the budget (20) stops early → complete:false, and L0..L49 are not all present.
    const r = await checkSource(source.id, { fetcher: async (url) => res(lever(100, 1000 + Number(new URL(url).searchParams.get("skip")))) });
    expect(r).toMatchObject({ outcome: "OK", complete: false, closedCount: 0 });
    expect((await open(source.id)).filter((id) => /^L\d{1,2}$/.test(id))).toHaveLength(50);
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).lastJobCount).toBe(50);
  });

  it("SUSPICIOUS (0 after ≥ 1, 4 → 0, 40 → 5) changes nothing about postings", async () => {
    for (const [before, after] of [[1, 0], [4, 0], [40, 5]]) {
      const { source } = await makeSource();
      const ids = Array.from({ length: before }, (_, i) => i + 1);
      await checkSource(source.id, { fetcher: ghFetcher(jobs(...ids)) });
      const snapshot = await postings(source.id);
      const r = await checkSource(source.id, { fetcher: ghFetcher(jobs(...ids.slice(0, after))) });
      expect(r).toMatchObject({ outcome: "SUSPICIOUS", errorCode: "suspicious_drop", closedCount: 0, newCount: 0, vars: { from: before, to: after } });
      expect(await postings(source.id)).toEqual(snapshot);
      const s = await prisma.companySource.findUnique({ where: { id: source.id } });
      expect(s).toMatchObject({ status: "NEEDS_ATTENTION", lastErrorCode: "suspicious_drop", lastJobCount: before });
    }
  });

  it("FAILED changes nothing; consecutiveFailures +1 per localDate only; day 3 → NEEDS_ATTENTION", async () => {
    const { source } = await makeSource();
    await checkSource(source.id, { fetcher: ghFetcher(jobs(1, 2)) });
    const snapshot = await postings(source.id);
    const err500 = ghFetcher({ status: 503, url: "x", headers: {}, text: "down" });
    let r = await checkSource(source.id, { fetcher: err500, localDate: "2027-01-01" });
    expect(r).toMatchObject({ outcome: "FAILED", errorCode: "server_error", closedCount: 0 });
    await checkSource(source.id, { fetcher: err500, localDate: "2027-01-01" });
    await checkSource(source.id, { fetcher: err500, localDate: "2027-01-01" });
    let s = await prisma.companySource.findUnique({ where: { id: source.id } });
    expect(s).toMatchObject({ consecutiveFailures: 1, status: "OK", lastErrorCode: "server_error" });
    await checkSource(source.id, { fetcher: err500, localDate: "2027-01-02" });
    s = await prisma.companySource.findUnique({ where: { id: source.id } });
    expect(s).toMatchObject({ consecutiveFailures: 2, status: "OK" });
    await checkSource(source.id, { fetcher: err500, localDate: "2027-01-03" });
    s = await prisma.companySource.findUnique({ where: { id: source.id } });
    expect(s).toMatchObject({ consecutiveFailures: 3, status: "NEEDS_ATTENTION" });
    expect(await postings(source.id)).toEqual(snapshot);
    r = await checkSource(source.id, { fetcher: ghFetcher(jobs(1, 2)) });
    s = await prisma.companySource.findUnique({ where: { id: source.id } });
    expect(s).toMatchObject({ consecutiveFailures: 0, status: "OK", lastErrorCode: null });
  });

  it("a retryable failure with attempts left is deferred and writes nothing", async () => {
    const { source } = await makeSource();
    const r = await checkSource(source.id, { fetcher: ghFetcher({ status: 500, url: "x", headers: {}, text: "" }), finalAttempt: false });
    expect(r).toMatchObject({ outcome: "FAILED", deferred: true });
    const s = await prisma.companySource.findUnique({ where: { id: source.id } });
    expect(s).toMatchObject({ consecutiveFailures: 0, lastErrorCode: null, lastCheckedAt: null });
  });

  it("a 404 board → not_found BROKEN; re-probe tells platform_changed and redirected_away apart", async () => {
    const notFound = { status: 404, url: "x", headers: {}, text: '{"status":404}' };
    const page = (url) => ({ status: 200, url, headers: { "content-type": "text/html" }, text: "<p>x</p>" });
    const cases = [
      [(u) => (u.includes("boards-api") ? notFound : page("https://acme.wd1.myworkdayjobs.com/External")), "platform_changed", "PLATFORM_CHANGED"],
      [(u) => (u.includes("boards-api") ? notFound : page("https://www.acme.example/")), "redirected_away", "OUTDATED"],
      [(u) => (u.includes("boards-api") ? notFound : page(u)), "not_found", "BROKEN"],
    ];
    for (const [route, code, status] of cases) {
      const { source } = await makeSource();
      const r = await checkSource(source.id, { fetcher: ghFetcher(route) });
      expect(r).toMatchObject({ outcome: "FAILED", errorCode: code });
      expect((await prisma.companySource.findUnique({ where: { id: source.id } })).status).toBe(status);
    }
  });

  it("overlap: a posting written by another check after this one started is never closed", async () => {
    const { source } = await makeSource();
    await checkSource(source.id, { fetcher: ghFetcher(jobs(1, 2)) });
    const fetcher = ghFetcher(async () => {
      // Another check of S inserts posting 9 while this check is fetching.
      await prisma.jobPosting.create({ data: { sourceId: source.id, externalId: "9", title: "New", url: "https://x/9", contentHash: "h" } });
      return jobs(1, 2);
    });
    const r = await checkSource(source.id, { fetcher });
    expect(r).toMatchObject({ outcome: "OK", closedCount: 0 });
    expect(await open(source.id)).toEqual(["1", "2", "9"]);
  });

  it("admin accept drop: skips only the drop rule, closes with ADMIN_ACCEPTED_DROP, audits", async () => {
    const admin = await makeUser({ role: "ADMIN" });
    const { source } = await makeSource();
    await checkSource(source.id, { fetcher: ghFetcher(jobs(1, 2, 3, 4, 5, 6)) });
    expect((await checkSource(source.id, { fetcher: ghFetcher(jobs(1)) })).outcome).toBe("SUSPICIOUS");
    const r = await checkSource(source.id, { fetcher: ghFetcher(jobs(1)), acceptDrop: true, actorId: admin.id });
    expect(r).toMatchObject({ outcome: "OK", closedCount: 5 });
    expect((await postings(source.id)).filter((p) => p.closedReason === "ADMIN_ACCEPTED_DROP")).toHaveLength(5);
    expect(await prisma.adminAudit.findFirst({ where: { action: "source.accept_drop", targetId: source.id, actorId: admin.id } })).toBeTruthy();
  });

  it("the same drop on 3 consecutive daily complete checks is accepted on the next one", async () => {
    const { source } = await makeSource();
    await checkSource(source.id, { fetcher: ghFetcher(jobs(1, 2, 3, 4, 5, 6)) });
    const runs = [];
    for (let d = 1; d <= 4; d++) runs.push(await prisma.checkRun.create({ data: { trigger: "SCHEDULED", localDate: `2027-02-0${d}`, scheduleKey: `daily:2027-02-0${d}` } }));
    for (let d = 0; d < 3; d++) {
      const r = await checkSource(source.id, { fetcher: ghFetcher(jobs(1)), runIds: [runs[d].id] });
      expect(r.outcome).toBe("SUSPICIOUS");
    }
    // A manual check in between neither advances nor resets the streak.
    const manual = await prisma.checkRun.create({ data: { trigger: "MANUAL", localDate: "2027-02-03" } });
    expect((await checkSource(source.id, { fetcher: ghFetcher(jobs(1)), runIds: [manual.id] })).outcome).toBe("SUSPICIOUS");
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).sameDropStreak).toBe(3);
    const r = await checkSource(source.id, { fetcher: ghFetcher(jobs(1)), runIds: [runs[3].id] });
    expect(r).toMatchObject({ outcome: "OK", closedCount: 5 });
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).sameDropStreak).toBe(0);
  });

  it("a different drop restarts the streak", async () => {
    const { source } = await makeSource();
    await checkSource(source.id, { fetcher: ghFetcher(jobs(1, 2, 3, 4, 5, 6, 7, 8, 9, 10)) });
    const run = async (d) => prisma.checkRun.create({ data: { trigger: "SCHEDULED", localDate: `2027-03-0${d}`, scheduleKey: `daily:2027-03-0${d}` } });
    await checkSource(source.id, { fetcher: ghFetcher(jobs(1)), runIds: [(await run(1)).id] });
    await checkSource(source.id, { fetcher: ghFetcher(jobs(1)), runIds: [(await run(2)).id] });
    await checkSource(source.id, { fetcher: ghFetcher(jobs(1, 2)), runIds: [(await run(3)).id] });
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).sameDropStreak).toBe(1);
  });
});
