// Scheduler hooks, run adoption, and the check → match → run-finished pipeline on the real DB.
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchState = vi.hoisted(() => ({ jobs: [] }));
vi.mock("#lib/sources/fetcher.js", async (orig) => {
  const real = await orig();
  return {
    ...real,
    politeFetch: vi.fn(async (url) => {
      const list = typeof fetchState.jobs === "function" ? await fetchState.jobs(url) : fetchState.jobs;
      return { status: 200, url, headers: { "content-type": "application/json" }, text: JSON.stringify({ jobs: list, meta: { total: list.length } }) };
    }),
  };
});

import { createDailyRun, enqueueMaintenance } from "#lib/jobs/handlers/schedule.js";
import { HANDLERS } from "#lib/jobs/handlers/index.js";
import { claimNext, complete } from "#lib/jobs/queue.js";
import { createRunWithChecks, effectiveRunState } from "#lib/sources/runs.js";
import { ghJob, makeSource, makeUser, prisma, resetDb, watch } from "./support/db.js";

beforeEach(async () => {
  await resetDb();
  fetchState.jobs = [];
});

/** Claim and run every ready item (a minimal worker loop), in claim order. */
async function drain(types) {
  const done = [];
  for (let i = 0; i < 200; i++) {
    const item = await claimNext("test-worker");
    if (!item) break;
    if (types && !types.includes(item.type)) throw new Error(`unexpected ${item.type}`);
    const ctx = { signal: new AbortController().signal, workerId: "test-worker", deadlineAt: Date.now() + 60000, progress: (o) => prisma.workItem.update({ where: { id: item.id }, data: { progressJson: o } }) };
    const result = await HANDLERS[item.type](item, ctx);
    await complete(item.id, result, { workerId: "test-worker" });
    done.push({ type: item.type, result });
  }
  return done;
}

describe("HANDLERS", () => {
  it("covers every phase-1a work type, plus match.ai (F6), the research types (F1–F3, phase 2) and Skill Mall sample stories", () => {
    expect(Object.keys(HANDLERS).sort()).toEqual(["company.facts", "company.search", "feed.generate", "maintenance.purge", "mall.avatars", "mall.prep", "mall.talk", "match.ai", "match.posting", "match.rescore", "match.watch", "source.check", "source.probe", "source.relink"]);
  });
});

describe("createDailyRun (Brief v1 change 25)", () => {
  it("creates one run with one check per active source, in one transaction", async () => {
    const u = await makeUser();
    const a = await makeSource();
    const b = await makeSource();
    const paused = await makeSource();
    await makeSource(); // nobody watches it
    await watch(u, a.source);
    await watch(u, b.source);
    await watch(u, paused.source, { paused: true });
    const adminPaused = await makeSource({ adminPausedAt: new Date() });
    await watch(u, adminPaused.source);
    const r = await createDailyRun({ localDate: "2027-03-14" });
    expect(r.created).toBe(true);
    const run = await prisma.checkRun.findUnique({ where: { id: r.checkRunId } });
    expect(run).toMatchObject({ trigger: "SCHEDULED", scheduleKey: "daily:2027-03-14", sourcesTotal: 2, status: "QUEUED" });
    const items = await prisma.workItem.findMany({ where: { type: "source.check" } });
    expect(items.map((i) => i.dedupeKey).sort()).toEqual([`check:${a.source.id}`, `check:${b.source.id}`].sort());
    const rows = await prisma.checkRunSource.findMany({ where: { runId: r.checkRunId } });
    expect(items.every((i) => i.scheduled && i.priority === 5 && rows.some((row) => row.workItemId === i.id))).toBe(true);
  });

  it("two concurrent schedulers produce one run and one set of items", async () => {
    const u = await makeUser();
    for (let i = 0; i < 5; i++) await watch(u, (await makeSource()).source);
    const tx = { maxWait: 5000, timeout: 30000 };
    const [x, y] = await Promise.all([
      prisma.$transaction((t) => createDailyRun({ localDate: "2027-11-07", tx: t }), tx),
      prisma.$transaction((t) => createDailyRun({ localDate: "2027-11-07", tx: t }), tx),
    ]);
    expect(x.checkRunId).toBe(y.checkRunId);
    expect([x.created, y.created].sort()).toEqual([false, true]);
    expect(await prisma.checkRun.count()).toBe(1);
    expect(await prisma.workItem.count({ where: { type: "source.check" } })).toBe(5);
  });

  it("is idempotent for the same date, and a new date makes a new run", async () => {
    const u = await makeUser();
    await watch(u, (await makeSource()).source);
    const a = await createDailyRun({ localDate: "2027-01-01" });
    const b = await createDailyRun({ localDate: "2027-01-01" });
    expect(b).toEqual({ checkRunId: a.checkRunId, created: false });
    expect(await prisma.workItem.count()).toBe(1);
  });

  it("adopts an active check instead of duplicating it", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    const manual = await prisma.$transaction((db) => createRunWithChecks({ db, trigger: "MANUAL", localDate: "2027-01-01", sourceIds: [source.id], requestedById: u.id }));
    const daily = await createDailyRun({ localDate: "2027-01-01" });
    const items = await prisma.workItem.findMany({ where: { type: "source.check" } });
    expect(items).toHaveLength(1);
    expect((await prisma.checkRunSource.findMany({ where: { workItemId: items[0].id } })).map((row) => row.runId).sort()).toEqual([manual.checkRunId, daily.checkRunId].sort());
    fetchState.jobs = [ghJob(1)];
    await drain();
    for (const id of [manual.checkRunId, daily.checkRunId]) {
      const run = await prisma.checkRun.findUnique({ where: { id } });
      expect(run).toMatchObject({ status: "DONE", sourcesOk: 1, newPostings: 1, matching: "done" });
      expect(run.finishedAt).toBeInstanceOf(Date);
    }
  });

  it("enqueueMaintenance dedupes on the dated key", async () => {
    await enqueueMaintenance({ localDate: "2027-01-01" });
    await enqueueMaintenance({ localDate: "2027-01-01" });
    expect(await prisma.workItem.count({ where: { type: "maintenance.purge" } })).toBe(1);
  });
});

describe("pipeline: check → match.posting fan-out → run finished (Brief v1 change 30)", () => {
  it("scores new postings for every watcher, and the run waits for matching", async () => {
    const [u1, u2, outsider] = [await makeUser(), await makeUser(), await makeUser()];
    const { source } = await makeSource();
    await watch(u1, source);
    await watch(u2, source);
    await prisma.profile.create({ data: { userId: u1.id, titles: ["Software Engineer"], remoteOk: true, profileHash: "h1" } });
    fetchState.jobs = [ghJob(1, { title: "Software Engineer" }), ghJob(2, { title: "Accountant" })];
    const r = await createDailyRun({ localDate: "2027-05-01" });

    // After the check only: sources done, matching still pending.
    const item = await claimNext("w");
    const ctx = { signal: new AbortController().signal, progress: async () => {} };
    await complete(item.id, await HANDLERS["source.check"](item, ctx), { workerId: "w" });
    let run = await prisma.checkRun.findUnique({ where: { id: r.checkRunId } });
    expect(run.finishedAt).toBeNull();
    expect(await effectiveRunState(run)).toMatchObject({ status: "RUNNING", matching: "pending", sourcesDone: 1 });

    const done = await drain(["match.posting"]);
    expect(done).toHaveLength(1);
    run = await prisma.checkRun.findUnique({ where: { id: r.checkRunId } });
    expect(run).toMatchObject({ status: "DONE", matching: "done" });
    const m1 = await prisma.jobMatch.findMany({ where: { userId: u1.id }, include: { posting: true } });
    const m2 = await prisma.jobMatch.findMany({ where: { userId: u2.id } });
    expect(m1).toHaveLength(2);
    expect(m2).toHaveLength(2);
    expect(await prisma.jobMatch.count({ where: { userId: outsider.id } })).toBe(0);
    const swe = m1.find((m) => m.posting.title === "Software Engineer");
    expect(swe).toMatchObject({ status: "NEW", hidden: false, method: "RULES" });
    expect(swe.score).toBeGreaterThanOrEqual(60);
    expect(m1.find((m) => m.posting.title === "Accountant").hidden).toBe(true);
  });

  it("a failed check on its final attempt records FAILED and still finishes the run as PARTIAL/FAILED", async () => {
    const u = await makeUser();
    const ok = await makeSource();
    const bad = await makeSource();
    await watch(u, ok.source);
    await watch(u, bad.source);
    fetchState.jobs = async (url) => (url.includes(bad.source.platformKey) ? Promise.reject(Object.assign(new Error("x"), { code: "ECONNRESET" })) : [ghJob(1)]);
    const r = await createDailyRun({ localDate: "2027-06-01" });
    await prisma.workItem.updateMany({ where: { type: "source.check" }, data: { maxAttempts: 1 } });
    await drain();
    const run = await prisma.checkRun.findUnique({ where: { id: r.checkRunId } });
    expect(run).toMatchObject({ status: "PARTIAL", sourcesOk: 1, sourcesFailed: 1 });
  });

  it("a retryable failure with attempts left is retried by the queue, writing nothing", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    fetchState.jobs = async () => Promise.reject(new (await import("#lib/sources/errors.js")).SourceError("server_error"));
    await createDailyRun({ localDate: "2027-06-02" });
    const item = await claimNext("w");
    await expect(HANDLERS["source.check"](item, { signal: new AbortController().signal, progress: async () => {} })).rejects.toMatchObject({ name: "WorkError", retryable: true, code: "server_error" });
    expect(await prisma.sourceCheck.count()).toBe(0);
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).lastErrorCode).toBeNull();
  });

  it("match.watch scores an existing company's open postings for a new watcher (ENG-2)", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const { source } = await makeSource();
    await watch(a, source);
    fetchState.jobs = [ghJob(1), ghJob(2)];
    await createDailyRun({ localDate: "2027-07-01" });
    await drain();
    await watch(b, source);
    const { enqueue } = await import("#lib/jobs/queue.js");
    await enqueue("match.watch", { userId: b.id, companyId: source.companyId }, { requestedById: b.id });
    await drain(["match.watch"]);
    expect(await prisma.jobMatch.count({ where: { userId: b.id } })).toBe(2);
  });
});
