// Round-2 run robustness on the real DB: R2-5 (checks that die without recording), R2-6 (two runs
// created at the same instant for one source), R2-7 (a crash after the diff commits).
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchState = vi.hoisted(() => ({ jobs: [] }));
const crash = vi.hoisted(() => ({ recordOnce: false }));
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
vi.mock("#lib/sources/runs.js", async (orig) => {
  const real = await orig();
  return {
    ...real,
    recordCheckForRuns: vi.fn(async (input) => {
      if (crash.recordOnce) {
        crash.recordOnce = false;
        throw new Error("simulated crash after the diff committed");
      }
      return real.recordCheckForRuns(input);
    }),
  };
});

import { createDailyRun } from "#lib/jobs/handlers/schedule.js";
import { HANDLERS } from "#lib/jobs/handlers/index.js";
import { claimNext, complete, recoverStaleLocks } from "#lib/jobs/queue.js";
import { runItem, onTerminalFailure } from "#lib/jobs/worker.js";
import { createRunWithChecks, isRunStalled, sweepUnfinishedRuns } from "#lib/sources/runs.js";
import { getToday } from "#lib/tracking/today.js";
import { localDate } from "#lib/time.js";
import { ghJob, makeSource, makeUser, prisma, resetDb, watch } from "./support/db.js";

beforeEach(async () => {
  await resetDb();
  fetchState.jobs = [];
  crash.recordOnce = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const ctx = () => ({ signal: new AbortController().signal, workerId: "w", deadlineAt: Date.now() + 60_000, progress: async () => {} });

async function drain() {
  for (let i = 0; i < 100; i++) {
    const item = await claimNext("w");
    if (!item) return;
    await runItem(item, { workerId: "w", handlers: HANDLERS });
  }
}

describe("R2-6 concurrent run adoption (ENG-R1-1)", () => {
  it("a daily run and a Check now created at the same instant both get today's result", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    fetchState.jobs = [ghJob(1)];
    let releaseDaily;
    const dailyHolding = new Promise((r) => (releaseDaily = r));
    let dailyInserted;
    const dailyReady = new Promise((r) => (dailyInserted = r));
    // T1: the daily run inserts check:S and holds its transaction open.
    const daily = prisma.$transaction(async (tx) => {
      const out = await createDailyRun({ localDate: "2027-05-10", tx });
      dailyInserted();
      await dailyHolding;
      return out;
    }, { maxWait: 5000, timeout: 30000 });
    await dailyReady;
    // T2: a manual run for the same source; its insert blocks on T1's unique-index entry.
    const manual = prisma.$transaction((tx) => createRunWithChecks({ db: tx, trigger: "MANUAL", localDate: "2027-05-10", sourceIds: [source.id], requestedById: u.id }), { maxWait: 5000, timeout: 30000 });
    await new Promise((r) => setTimeout(r, 200));
    releaseDaily();
    const [d, m] = await Promise.all([daily, manual]);
    expect(m.adopted + m.enqueued).toBe(1);
    expect(await prisma.workItem.count({ where: { type: "source.check" } })).toBe(1);
    await drain();
    for (const runId of [d.checkRunId, m.checkRunId]) {
      const run = await prisma.checkRun.findUnique({ where: { id: runId } });
      expect(run.finishedAt).not.toBeNull();
      expect(await prisma.sourceCheck.count({ where: { runId, outcome: "OK" } })).toBe(1);
    }
  });
});

describe("R2-7 matching survives a crash after the diff commits (ENG-R1-3)", () => {
  it("the retry still produces matches", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    await prisma.profile.create({ data: { userId: u.id, titles: ["Software Engineer"], remoteOk: true, profileHash: "h" } });
    fetchState.jobs = [ghJob(1, { title: "Software Engineer" }), ghJob(2, { title: "Senior Software Engineer" })];
    const r = await createDailyRun({ localDate: "2027-05-11" });
    crash.recordOnce = true;
    const item = await claimNext("w");
    await expect(HANDLERS["source.check"](item, ctx())).rejects.toThrow(/simulated crash/);
    // The deploy path leaves it RUNNING and re-queues it.
    await prisma.workItem.update({ where: { id: item.id }, data: { status: "QUEUED", lockedBy: null, lockedAt: null } });
    await drain();
    expect(await prisma.jobMatch.count({ where: { userId: u.id } })).toBe(2);
    const run = await prisma.checkRun.findUnique({ where: { id: r.checkRunId } });
    expect(run.finishedAt).not.toBeNull();
  });
});

describe("R2-5 a check that dies without recording (ENG-R1-2)", () => {
  it("handler error on the final attempt: FAILED SourceCheck, run finishes, Today shows a flag", async () => {
    const u = await makeUser();
    const { source } = await makeSource({ status: "OK", lastJobCount: 1 });
    await watch(u, source);
    fetchState.jobs = [ghJob(1)];
    const r = await createDailyRun({ localDate: localDate() });
    await prisma.workItem.updateMany({ where: { type: "source.check" }, data: { maxAttempts: 1 } });
    crash.recordOnce = true; // the handler throws an unexpected error after fetching
    const item = await claimNext("w");
    expect(await runItem(item, { workerId: "w", handlers: HANDLERS })).toBe("failed");
    const check = await prisma.sourceCheck.findFirst({ where: { runId: r.checkRunId } });
    expect(check).toMatchObject({ outcome: "FAILED", errorCode: "server_error" });
    await drain();
    const run = await prisma.checkRun.findUnique({ where: { id: r.checkRunId } });
    expect(run.finishedAt).not.toBeNull();
    const today = await getToday(u);
    expect(today.allSourcesOk).toBe(false);
    expect(today.flags).toHaveLength(1);
    expect(today.flags[0]).toMatchObject({ code: "server_error", severity: "muted" });
    expect(today.sourceSummary.attention).toBe(1);
  });

  it("stale-lock recovery on the final attempt records FAILED (timeout) for every adopting run", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    const r = await createDailyRun({ localDate: "2027-05-12" });
    await prisma.workItem.updateMany({ where: { type: "source.check" }, data: { maxAttempts: 1 } });
    const item = await claimNext("w");
    const out = await recoverStaleLocks({ now: new Date(Date.now() + 10 * 60_000), onFailed: (i, e) => onTerminalFailure(i, e) });
    expect(out.failed).toBe(1);
    expect(await prisma.sourceCheck.findFirst({ where: { runId: r.checkRunId } })).toMatchObject({ outcome: "FAILED", errorCode: "timeout" });
    expect((await prisma.checkRun.findUnique({ where: { id: r.checkRunId } })).status).toBe("FAILED");
    expect((await prisma.workItem.findUnique({ where: { id: item.id } })).status).toBe("FAILED");
  });

  it("the sweep repairs a run whose check item was cancelled, and an unfinished run is stalled after 20 min", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    const r = await createDailyRun({ localDate: "2027-05-13" });
    const run = await prisma.checkRun.findUnique({ where: { id: r.checkRunId } });
    expect(await isRunStalled(run, { now: new Date(Date.now() + 21 * 60_000) })).toBe(true);
    expect(await isRunStalled(run)).toBe(false);
    await prisma.workItem.updateMany({ where: { type: "source.check" }, data: { status: "CANCELLED" } });
    const out = await sweepUnfinishedRuns({ now: new Date(Date.now() + 60 * 60_000) });
    expect(out).toMatchObject({ repaired: 1, finished: 1 });
    expect((await prisma.checkRun.findUnique({ where: { id: r.checkRunId } })).finishedAt).not.toBeNull();
    // A finished run is never stalled.
    expect(await isRunStalled(await prisma.checkRun.findUnique({ where: { id: r.checkRunId } }), { now: new Date(Date.now() + 99 * 60_000) })).toBe(false);
  });
});

describe("R2-4 Today describes the caller's own checks", () => {
  it("scheduled run at 06:02, manual check at 10:14 → lastChecked.newestAt is 10:14; myActiveRun survives a reload", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    const date = localDate();
    const sixOhTwo = new Date();
    sixOhTwo.setHours(sixOhTwo.getHours() - 4);
    const tenFourteen = new Date();
    const daily = await prisma.checkRun.create({ data: { trigger: "SCHEDULED", scheduleKey: `daily:${date}`, localDate: date, sourcesTotal: 1, sourcesOk: 1, status: "DONE", matching: "done", createdAt: sixOhTwo, startedAt: sixOhTwo, finishedAt: sixOhTwo } });
    await prisma.sourceCheck.create({ data: { runId: daily.id, sourceId: source.id, outcome: "OK", createdAt: sixOhTwo } });
    const manual = await prisma.checkRun.create({ data: { trigger: "MANUAL", requestedById: u.id, localDate: date, sourcesTotal: 1, status: "DONE", matching: "done", finishedAt: tenFourteen } });
    await prisma.sourceCheck.create({ data: { runId: manual.id, sourceId: source.id, outcome: "OK", createdAt: tenFourteen } });
    let t = await getToday(u);
    expect(t.lastChecked.newestAt).toBe(tenFourteen.toISOString());
    expect(t.todayRun).toMatchObject({ state: "done", checkRunId: daily.id, sourcesTotal: 1, sourcesDone: 1 });
    expect(t.allSourcesOk).toBe(true);
    expect(t.myActiveRun).toBeNull();
    // A Check now in progress is reported, so the banner survives a reload.
    const running = await prisma.checkRun.create({ data: { trigger: "MANUAL", requestedById: u.id, localDate: date, sourcesTotal: 1, status: "RUNNING", startedAt: new Date() } });
    t = await getToday(u);
    expect(t.myActiveRun).toEqual({ checkRunId: running.id, sourcesDone: 0, sourcesTotal: 1 });
  });

  it("a scheduled run with none of my sources is 'done' for me with no finish time", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    const date = localDate();
    await prisma.checkRun.create({ data: { trigger: "SCHEDULED", scheduleKey: `daily:${date}`, localDate: date, status: "DONE", matching: "done", finishedAt: new Date() } });
    const t = await getToday(u);
    expect(t.todayRun).toMatchObject({ state: "done", finishedAt: null, sourcesTotal: 0 });
    expect(t.allSourcesOk).toBe(false);
  });

  it("admin-paused sources leave total and are counted as paused", async () => {
    const u = await makeUser();
    const a = await makeSource();
    const b = await makeSource({ adminPausedAt: new Date() });
    await watch(u, a.source);
    await watch(u, b.source);
    const t = await getToday(u);
    expect(t.sourceSummary).toMatchObject({ total: 1, paused: 1 });
  });
});

describe("maintenance.purge (accepted drift, ENG-R1-11)", () => {
  it("deletes unverified self-registered users older than 7 days, keeps invited and fresh ones; a finished purge isn't re-enqueued", async () => {
    const old = new Date(Date.now() - 8 * 86_400_000);
    const stale = await makeUser({ emailVerifiedAt: null, selfRegistered: true, createdAt: old });
    const invited = await makeUser({ emailVerifiedAt: null, selfRegistered: false, createdAt: old });
    const fresh = await makeUser({ emailVerifiedAt: null, selfRegistered: true });
    const out = await HANDLERS["maintenance.purge"]({ payload: {} }, {});
    expect(out.unverifiedUsers).toBe(1);
    expect(await prisma.user.findUnique({ where: { id: stale.id } })).toBeNull();
    expect(await prisma.user.findUnique({ where: { id: invited.id } })).not.toBeNull();
    expect(await prisma.user.findUnique({ where: { id: fresh.id } })).not.toBeNull();
    const { enqueueMaintenance } = await import("#lib/jobs/handlers/schedule.js");
    await enqueueMaintenance({ localDate: "2027-02-02" });
    await prisma.workItem.updateMany({ where: { type: "maintenance.purge" }, data: { status: "DONE" } });
    await enqueueMaintenance({ localDate: "2027-02-02" });
    expect(await prisma.workItem.count({ where: { type: "maintenance.purge" } })).toBe(1);
  });
});

describe("ENG-R1-13 a retry doesn't inherit progress.finished", () => {
  it("claim clears progressJson", async () => {
    const { enqueue } = await import("#lib/jobs/queue.js");
    const { id } = await enqueue("match.posting", { postingIds: [], runIds: [] }, { userInitiated: false });
    await prisma.workItem.update({ where: { id }, data: { progressJson: { finished: true } } });
    const claimed = await claimNext("w");
    expect(claimed.id).toBe(id);
    expect(claimed.progressJson).toBeNull();
    expect((await prisma.workItem.findUnique({ where: { id } })).progressJson).toBeNull();
  });
});
