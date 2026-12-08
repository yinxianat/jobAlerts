// Phase 2 S-1 follow-ups on the real test DB: the one-release legacy shim for runs the old web
// process creates during the deploy (ENG-S1-1, ENG-S1-4), the purge of run bookkeeping (ENG-S1-2),
// the run-creation retry on a deadlock or lock timeout (ENG-S1-3), and the onDone hook assertion
// (ENG-S1-6). REMOVE the "legacy" block together with the shim in the phase-2 cleanup migration task.
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchState = vi.hoisted(() => ({ jobs: [], calls: 0 }));
vi.mock("#lib/sources/fetcher.js", async (orig) => {
  const real = await orig();
  return {
    ...real,
    politeFetch: vi.fn(async (url) => {
      fetchState.calls += 1;
      const list = fetchState.jobs;
      return { status: 200, url, headers: { "content-type": "application/json" }, text: JSON.stringify({ jobs: list, meta: { total: list.length } }) };
    }),
  };
});

import { DONE_HOOKS, HANDLERS } from "#lib/jobs/handlers/index.js";
import { assertDoneHooks, claimNext, complete, setDoneHooks } from "#lib/jobs/queue.js";
import { runItem, runWorker } from "#lib/jobs/worker.js";
import { purgeHandler, RETENTION_DAYS } from "#lib/jobs/handlers/purge.js";
import { createRunWithChecks, isRetryableTxError, settleCheck, sweepUnfinishedRuns } from "#lib/sources/runs.js";
import { logger } from "#lib/logger.js";
import { startManualRun } from "#lib/sources/watch.js";
import { addCompany, addCompanySource } from "#lib/companies/service.js";
import { localDate } from "#lib/time.js";
import { ghJob, makeSource, makeUser, prisma, resetDb, watch } from "./support/db.js";

const TX = { maxWait: 5000, timeout: 30000 };
const DAY = 86_400_000;

beforeEach(async () => {
  await resetDb();
  fetchState.jobs = [ghJob(1, { title: "Software Engineer" }), ghJob(2, { title: "Senior Software Engineer" })];
  fetchState.calls = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function drain() {
  for (let i = 0; i < 100; i++) {
    const item = await claimNext("w");
    if (!item) return;
    await runItem(item, { workerId: "w", handlers: HANDLERS });
  }
}

async function profileFor(user) {
  await prisma.profile.create({ data: { userId: user.id, titles: ["Software Engineer"], remoteOk: true, profileHash: "h" } });
}

/** What the phase-1a web process wrote for a run: a CheckRun, no CheckRunSource rows. */
function oldRun(user, { sourcesTotal, companyId = null, ...counters }) {
  return prisma.checkRun.create({ data: { trigger: "MANUAL", requestedById: user.id, companyId, localDate: localDate(), status: "QUEUED", sourcesTotal, ...counters } });
}

/** A phase-1a `source.check` item: the runs it serves in `payload.runIds`. */
function oldCheckItem(sourceId, runIds, extra = {}, data = {}) {
  return prisma.workItem.create({ data: { type: "source.check", payload: { sourceId, runIds, ...extra }, dedupeKey: `check:${sourceId}`, priority: 2, ...data } });
}

describe("ENG-S1-1 legacy shim: runs created by the old web process during the deploy", () => {
  it("an old-format run created after the migration finishes DONE through the new worker, after its matching", async () => {
    const u = await makeUser();
    const { source: skipped } = await makeSource();
    const { source, company } = await makeSource();
    await watch(u, source);
    await profileFor(u);
    // The old web: one source skipped (a bare SourceCheck + counter), one enqueued with runIds,
    // and the new watcher's match.watch with runIds. No rows, no links.
    const run = await oldRun(u, { sourcesTotal: 2, companyId: company.id, sourcesSkipped: 1 });
    await prisma.sourceCheck.create({ data: { runId: run.id, sourceId: skipped.id, outcome: "SKIPPED", errorCode: "checked_recently" } });
    const item = await oldCheckItem(source.id, [run.id]);
    const mw = await prisma.workItem.create({ data: { type: "match.watch", payload: { userId: u.id, companyId: company.id, runIds: [run.id] }, priority: 9 } });

    // The new worker runs the check first (the match.watch is still queued).
    const claimed = await claimNext("w");
    expect(claimed.id).toBe(item.id);
    expect(await runItem(claimed, { workerId: "w", handlers: HANDLERS })).toBe("done");
    let fresh = await prisma.checkRun.findUnique({ where: { id: run.id } });
    expect(fresh.finishedAt).toBeNull(); // its match.watch is now linked and still pending
    expect(fresh).toMatchObject({ status: "RUNNING", sourcesOk: 1, sourcesSkipped: 1 });
    expect(await prisma.matchLink.findUnique({ where: { matchItemId: mw.id } })).toMatchObject({ runId: run.id });
    const rows = await prisma.checkRunSource.findMany({ where: { runId: run.id }, orderBy: { sourceId: "asc" } });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.state === "DONE")).toBe(true);
    expect(rows.find((r) => r.sourceId === source.id)).toMatchObject({ workItemId: item.id });

    await drain();
    fresh = await prisma.checkRun.findUnique({ where: { id: run.id } });
    expect(fresh).toMatchObject({ status: "DONE", matching: "done", sourcesOk: 1, sourcesSkipped: 1, sourcesFailed: 0 });
    const done = await prisma.workItem.findUnique({ where: { id: mw.id } });
    expect(done.status).toBe("DONE");
    expect(fresh.finishedAt.getTime()).toBeGreaterThanOrEqual(done.finishedAt.getTime());
    expect(await prisma.jobMatch.count({ where: { userId: u.id } })).toBeGreaterThan(0);
  });

  it("a check item the old web joined (runIds appended) settles both runs", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const { source } = await makeSource();
    const ra = await startManualRun({ userId: a.id, sourceIds: [source.id] });
    const item = await prisma.workItem.findFirst({ where: { type: "source.check" } });
    const rb = await oldRun(b, { sourcesTotal: 1 });
    await prisma.workItem.update({ where: { id: item.id }, data: { payload: { ...item.payload, runIds: [rb.id] } } });
    await drain();
    for (const id of [ra.checkRunId, rb.id]) {
      expect(await prisma.checkRun.findUnique({ where: { id } })).toMatchObject({ status: "DONE", sourcesOk: 1 });
    }
    expect(fetchState.calls).toBe(1);
  });

  it("an old web joining a check after it settled: the sweep gives that run a copy of the result", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const { source } = await makeSource();
    await startManualRun({ userId: a.id, sourceIds: [source.id] });
    const w = await claimNext("w");
    await HANDLERS["source.check"](w, { signal: new AbortController().signal, workerId: "w", deadlineAt: Date.now() + 60_000, progress: async () => {} });
    const rb = await oldRun(b, { sourcesTotal: 1 }); // the old web adopts W (not sealed, so it can)
    await prisma.workItem.update({ where: { id: w.id }, data: { payload: { ...w.payload, runIds: [rb.id] } } });
    await complete(w.id, {}, { workerId: "w" });
    expect((await prisma.checkRun.findUnique({ where: { id: rb.id } })).finishedAt).toBeNull();
    await sweepUnfinishedRuns({ olderThanMs: 60 * 60_000, repairAfterMs: 0 });
    // Copied, and (like any late joiner) it waits for W's match items before it finishes.
    expect(await prisma.checkRun.findUnique({ where: { id: rb.id } })).toMatchObject({ status: "RUNNING", matching: "pending", sourcesOk: 1, sourcesFailed: 0 });
    await drain();
    expect(await prisma.checkRun.findUnique({ where: { id: rb.id } })).toMatchObject({ status: "DONE", sourcesOk: 1, sourcesFailed: 0 });
    expect(await prisma.sourceCheck.findFirst({ where: { runId: rb.id } })).toMatchObject({ outcome: "OK", workItemId: w.id });
  });
});

describe("ENG-S1-4 legacy shim: an item sealed by the phase-1a worker counts as settled", () => {
  it("is not fetched again, and a run that joins it gets a copy of its result", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const { source } = await makeSource();
    // Phase 1a: the worker recorded the check for run R0 and sealed the item; the stopped worker re-queued it.
    const r0 = await oldRun(a, { sourcesTotal: 1, sourcesOk: 1, status: "DONE", matching: "done", finishedAt: new Date() });
    await prisma.sourceCheck.create({ data: { runId: r0.id, sourceId: source.id, outcome: "OK", jobCount: 7, newCount: 3, httpStatus: 200 } });
    const sealed = await oldCheckItem(source.id, [r0.id], { sealed: true });
    // The new web joins it: a copy of the legacy result, the run finished at once.
    const rb = await prisma.$transaction((db) => createRunWithChecks({ db, trigger: "MANUAL", localDate: localDate(), sourceIds: [source.id], requestedById: b.id }), TX);
    expect(rb).toMatchObject({ adopted: 1, enqueued: 0 });
    expect(await prisma.checkRun.findUnique({ where: { id: rb.checkRunId } })).toMatchObject({ status: "DONE", sourcesOk: 1 });
    expect(await prisma.sourceCheck.findFirst({ where: { runId: rb.checkRunId } })).toMatchObject({ outcome: "OK", jobCount: 7, workItemId: sealed.id });
    // A run that joined it PENDING (before this release could see `sealed`) is settled by the handler with that copy.
    const rc = await oldRun(b, { sourcesTotal: 1 });
    await prisma.checkRunSource.create({ data: { runId: rc.id, sourceId: source.id, state: "PENDING", workItemId: sealed.id } });
    await drain();
    expect(fetchState.calls).toBe(0);
    expect((await prisma.workItem.findUnique({ where: { id: sealed.id } })).resultJson).toMatchObject({ alreadyRecorded: true });
    expect(await prisma.checkRun.findUnique({ where: { id: rc.id } })).toMatchObject({ status: "DONE", sourcesOk: 1 });
  });

  it("settleCheck on a sealed item records nothing new for its own runs", async () => {
    const a = await makeUser();
    const { source } = await makeSource();
    const r0 = await oldRun(a, { sourcesTotal: 1, sourcesOk: 1, status: "DONE", matching: "done", finishedAt: new Date() });
    await prisma.sourceCheck.create({ data: { runId: r0.id, sourceId: source.id, outcome: "OK", jobCount: 7 } });
    const sealed = await oldCheckItem(source.id, [r0.id], { sealed: true });
    expect(await settleCheck({ workItemId: sealed.id, sourceId: source.id, outcome: "FAILED", errorCode: "timeout" })).toEqual([]);
    expect(await prisma.sourceCheck.count()).toBe(1);
  });
});

describe("ENG-S1-2 purge of run bookkeeping", () => {
  it("deletes CheckRunSource and MatchLink rows of runs finished before the SourceCheck retention, and keeps the rest", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    const old = new Date(Date.now() - (RETENTION_DAYS.sourceCheck + 2) * DAY);
    const recent = new Date(Date.now() - 2 * DAY);
    const mk = async (finishedAt, createdAt) => {
      const run = await prisma.checkRun.create({ data: { trigger: "MANUAL", localDate: "2026-01-01", status: finishedAt ? "DONE" : "RUNNING", sourcesTotal: 1, finishedAt, createdAt } });
      await prisma.checkRunSource.create({ data: { runId: run.id, sourceId: source.id, state: finishedAt ? "DONE" : "PENDING" } });
      const item = await prisma.workItem.create({ data: { type: "match.watch", payload: { userId: u.id }, status: "QUEUED" } });
      await prisma.matchLink.create({ data: { matchItemId: item.id, runId: run.id } });
      return run;
    };
    const gone = await mk(old, old);
    const kept = await mk(recent, old);
    const open = await mk(null, old); // never finished: the sweep's business, not the purge's
    const out = await purgeHandler({}, {});
    expect(out).toMatchObject({ checkRunSource: 1, matchLink: 1 });
    expect(await prisma.checkRunSource.count({ where: { runId: gone.id } })).toBe(0);
    expect(await prisma.matchLink.count({ where: { runId: gone.id } })).toBe(0);
    for (const r of [kept, open]) {
      expect(await prisma.checkRunSource.count({ where: { runId: r.id } })).toBe(1);
      expect(await prisma.matchLink.count({ where: { runId: r.id } })).toBe(1);
    }
    expect(await prisma.checkRun.count()).toBe(3); // the runs themselves are kept (history)
  });
});

describe("ENG-S1-3 run creation retries once on a deadlock or lock timeout", () => {
  it("recognises 40P01 and 55P03 and nothing else", () => {
    expect(isRetryableTxError({ code: "P2010", meta: { code: "40P01" } })).toBe(true);
    expect(isRetryableTxError({ cause: { code: "55P03" } })).toBe(true);
    expect(isRetryableTxError({ meta: { driverAdapterError: { cause: { originalCode: "40P01" } } } })).toBe(true);
    expect(isRetryableTxError(new Error("ERROR: deadlock detected"))).toBe(true);
    expect(isRetryableTxError({ code: "P2002" })).toBe(false);
    expect(isRetryableTxError({ code: "57014", message: "canceling statement due to statement timeout" })).toBe(false);
    expect(isRetryableTxError(new Error("boom"))).toBe(false);
  });

  it("a real deadlock inside the run's creation is rolled back to its savepoint and retried; the caller's transaction commits", async () => {
    const warn = vi.spyOn(logger, "warn");
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    const key = "daily:2027-06-01";
    const manual = await startManualRun({ userId: u.id, sourceIds: [source.id] }); // an active check item W
    const w = await prisma.workItem.findFirst({ where: { type: "source.check" } });
    let releaseOther;
    const otherMayGo = new Promise((r) => (releaseOther = r));
    let otherLocked;
    const otherHasLock = new Promise((r) => (otherLocked = r));
    // "Other" holds W FOR UPDATE (as a settle does) and then inserts the same daily run key.
    const other = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "WorkItem" WHERE "id" = ${w.id} FOR UPDATE`;
      otherLocked();
      await otherMayGo;
      await tx.$executeRaw`INSERT INTO "CheckRun" ("id", "trigger", "scheduleKey", "localDate", "status", "matching", "sourcesTotal", "createdAt")
        VALUES (${"other-run"}, 'SCHEDULED'::"RunTrigger", ${key}, '2027-06-01', 'QUEUED', 'pending', 0, (now() AT TIME ZONE 'UTC'))
        ON CONFLICT ("scheduleKey") DO NOTHING`;
    }, TX).then(() => "ok", (e) => e);
    await otherHasLock;
    // Ours inserts the key, then waits FOR SHARE on W; Other then waits on our key: a cycle.
    const ours = prisma.$transaction(async (tx) => {
      setTimeout(releaseOther, 300);
      return createRunWithChecks({ db: tx, trigger: "SCHEDULED", localDate: "2027-06-01", sourceIds: [source.id], scheduleKey: key });
    }, TX);
    const [r, otherResult] = await Promise.all([ours, other]);
    expect(await prisma.checkRun.count({ where: { scheduleKey: key } })).toBe(1);
    // Ours waited first, so its deadlock check fires first and Postgres aborts ours (the victim):
    // rolled back to the savepoint, retried, and it found Other's run. Other committed.
    expect(otherResult).toBe("ok");
    expect(warn).toHaveBeenCalledWith("runs", expect.stringMatching(/deadlock/), expect.anything());
    expect(r).toMatchObject({ checkRunId: "other-run", created: false });
    expect(manual.checkRunId).toBeTruthy();
  });
});

describe("ENG-S1-6 the onDone hooks must be registered", () => {
  it("assertDoneHooks passes once handlers/index.js is loaded, and throws without the hooks", () => {
    expect(() => assertDoneHooks()).not.toThrow();
    setDoneHooks({});
    try {
      expect(() => assertDoneHooks()).toThrow(/done hook/i);
    } finally {
      setDoneHooks(DONE_HOOKS);
    }
  });

  it("runWorker refuses to start without the hooks", async () => {
    setDoneHooks({});
    try {
      const controller = new AbortController();
      await expect(runWorker({ workerId: "w", version: "t", concurrency: 1, signal: controller.signal, scheduler: { tick: async () => ({}) } })).rejects.toThrow(/done hook/i);
    } finally {
      setDoneHooks(DONE_HOOKS);
    }
  });
});

describe("SEC-P2-3 Company.foundingPlatform", () => {
  /** A finished probe of a page that may not exist yet. */
  const probe = (user, { platform, platformKey, url }) => prisma.workItem.create({
    data: { type: "source.probe", payload: { url }, status: "DONE", requestedById: user.id, resultJson: { ok: true, platform, platformKey, canonicalUrl: url, companyNameGuess: "Springfield County", jobCount: 1 } },
  });

  it("is set to the source's platform when a new source creates the company, and never changed afterwards", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const neogov = { platform: "NEOGOV", platformKey: "springfield", url: "https://www.governmentjobs.com/careers/springfield" };
    const added = await addCompany(a, { probeWorkItemId: (await probe(a, neogov)).id });
    const companyId = added.company.id;
    expect(await prisma.company.findUnique({ where: { id: companyId } })).toMatchObject({ foundingPlatform: "NEOGOV" });

    // Another platform's page added to the same company, and a second user adding the first page: unchanged.
    const gh = { platform: "GREENHOUSE", platformKey: "springfield", url: "https://job-boards.greenhouse.io/springfield" };
    await addCompanySource(a, companyId, { probeWorkItemId: (await probe(a, gh)).id });
    await addCompany(b, { probeWorkItemId: (await probe(b, neogov)).id });
    expect(await prisma.company.findUnique({ where: { id: companyId } })).toMatchObject({ foundingPlatform: "NEOGOV" });
    expect(await prisma.company.count()).toBe(1);
  });

  it("a company that already has one keeps it when a new source is attached to it", async () => {
    const a = await makeUser();
    const { company, source } = await makeSource();
    await prisma.company.update({ where: { id: company.id }, data: { foundingPlatform: "USAJOBS" } });
    await watch(a, source);
    const lever = { platform: "LEVER", platformKey: "acme-lever", url: "https://jobs.lever.co/acme-lever" };
    await addCompanySource(a, company.id, { probeWorkItemId: (await probe(a, lever)).id });
    expect(await prisma.company.findUnique({ where: { id: company.id } })).toMatchObject({ foundingPlatform: "USAJOBS" });
  });
});
