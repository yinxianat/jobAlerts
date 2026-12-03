// ENG-R1-18 (phase 2 exit item): the real worker loop + the real scheduler + the real hooks and
// handlers together, ticking on both 2027 DST dates. On each date: nothing at 05:59 local, the run
// is created at 06:00 local, the worker is stopped mid-run (SIGTERM path) and restarted, and the
// day ends with exactly one run, DONE, with every match created.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchState = vi.hoisted(() => ({ jobs: [], delayMs: 0, started: 0 }));
vi.mock("#lib/sources/fetcher.js", async (orig) => {
  const real = await orig();
  return {
    ...real,
    politeFetch: vi.fn(async (url, { signal } = {}) => {
      fetchState.started += 1;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, fetchState.delayMs);
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        }, { once: true });
      });
      const list = fetchState.jobs;
      return { status: 200, url, headers: { "content-type": "application/json" }, text: JSON.stringify({ jobs: list, meta: { total: list.length } }) };
    }),
  };
});

import { runWorker } from "#lib/jobs/worker.js";
import { createScheduler } from "#lib/jobs/scheduler.js";
import { ghJob, makeSource, makeUser, prisma, resetDb, watch } from "./support/db.js";

let savedEnv;
beforeEach(async () => {
  await resetDb();
  savedEnv = { tz: process.env.SCHEDULE_TIMEZONE, at: process.env.DAILY_RUN_LOCAL_TIME };
  delete process.env.SCHEDULE_TIMEZONE; // America/Los_Angeles
  delete process.env.DAILY_RUN_LOCAL_TIME; // 06:00
  fetchState.jobs = [ghJob(1, { title: "Software Engineer" }), ghJob(2, { title: "Senior Software Engineer" })];
  fetchState.delayMs = 0;
  fetchState.started = 0;
  for (const level of ["error", "warn", "log"]) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  for (const [name, value] of [["SCHEDULE_TIMEZONE", savedEnv.tz], ["DAILY_RUN_LOCAL_TIME", savedEnv.at]]) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  vi.restoreAllMocks();
});

async function until(fn, { timeout = 30_000, message = "condition" } = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${message}`);
}

/** Start the real worker; its scheduler is the real one, ticking at the test's clock. */
function startWorker(clock, workerId) {
  const real = createScheduler();
  const controller = new AbortController();
  const done = runWorker({ workerId, version: "dst-test", concurrency: 2, signal: controller.signal, scheduler: { tick: () => real.tick(clock.now) } });
  return { stop: async () => { controller.abort(); return done; } };
}

describe.each([
  // Spring forward: 06:00 PDT is 13:00Z; 12:59Z is 05:59 PDT.
  { date: "2027-03-14", before: "2027-03-14T12:59:00Z", at: "2027-03-14T13:00:00Z" },
  // Fall back: 06:00 PST is 14:00Z; 13:00Z is only 05:00 PST (it would be 06:00 under PDT).
  { date: "2027-11-07", before: "2027-11-07T13:00:00Z", at: "2027-11-07T14:00:00Z" },
])("ENG-R1-18 worker + scheduler on the DST date $date", ({ date, before, at }) => {
  it("creates one run at 06:00 local, survives a mid-run worker stop, and finishes DONE with every match", { timeout: 90_000 }, async () => {
    const u = await makeUser();
    await prisma.profile.create({ data: { userId: u.id, titles: ["Software Engineer"], remoteOk: true, profileHash: "h" } });
    const sources = [];
    for (let i = 0; i < 3; i++) {
      const { source } = await makeSource();
      await watch(u, source);
      sources.push(source);
    }

    // 05:59 local: nothing yet.
    expect((await createScheduler().tick(new Date(before))).dailyRun).toBe("not_yet");
    expect(await prisma.checkRun.count()).toBe(0);

    // 06:00 local: the first worker's start-up tick creates the run; stop it while checks are in flight.
    const clock = { now: new Date(at) };
    fetchState.delayMs = 5_000;
    const first = startWorker(clock, "dst-1");
    const run = await until(() => prisma.checkRun.findUnique({ where: { scheduleKey: `daily:${date}` } }), { message: "the daily run" });
    await until(() => fetchState.started > 0, { message: "a check in flight" });
    const { requeued } = await first.stop();
    expect(requeued).toBeGreaterThan(0);
    expect(await prisma.workItem.count({ where: { status: "RUNNING" } })).toBe(0);
    expect((await prisma.checkRun.findUnique({ where: { id: run.id } })).finishedAt).toBeNull();

    // Restart (a deploy): the tick finds the run, the worker finishes it.
    fetchState.delayMs = 0;
    await prisma.workItem.updateMany({ where: { status: "QUEUED" }, data: { runAfter: new Date() } });
    const second = startWorker(clock, "dst-2");
    try {
      await until(async () => (await prisma.checkRun.findUnique({ where: { id: run.id } })).finishedAt, { timeout: 60_000, message: "the run to finish" });
    } finally {
      await second.stop();
    }

    expect(await prisma.checkRun.count({ where: { trigger: "SCHEDULED" } })).toBe(1);
    const finished = await prisma.checkRun.findUnique({ where: { id: run.id } });
    expect(finished).toMatchObject({ localDate: date, status: "DONE", matching: "done", sourcesTotal: 3, sourcesOk: 3 });
    expect(await prisma.checkRunSource.count({ where: { runId: run.id, state: "DONE" } })).toBe(3);
    expect(await prisma.sourceCheck.count({ where: { runId: run.id } })).toBe(3);
    expect(await prisma.jobMatch.count({ where: { userId: u.id } })).toBe(6);
    expect(await prisma.workItem.count({ where: { type: "source.check" } })).toBe(3); // no duplicate checks after the restart
  });
});
