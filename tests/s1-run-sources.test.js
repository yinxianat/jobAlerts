// Phase 2 S-1 (ENG-P2-2, ENG-P2-3, ENG-P2-4) on the real test DB: the join/settle protocol around
// CheckRunSource, MatchLink-derived matching, and the migration's backfill of in-flight runs.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchState = vi.hoisted(() => ({ jobs: [] }));
vi.mock("#lib/sources/fetcher.js", async (orig) => {
  const real = await orig();
  return {
    ...real,
    politeFetch: vi.fn(async (url) => {
      const list = fetchState.jobs;
      return { status: 200, url, headers: { "content-type": "application/json" }, text: JSON.stringify({ jobs: list, meta: { total: list.length } }) };
    }),
  };
});

import { HANDLERS } from "#lib/jobs/handlers/index.js";
import { WorkError, cancel, claimNext, complete, recoverStaleLocks } from "#lib/jobs/queue.js";
import { runItem, onTerminalFailure } from "#lib/jobs/worker.js";
import { createDailyRun } from "#lib/jobs/handlers/schedule.js";
import { addCompany } from "#lib/companies/service.js";
import { startManualRun } from "#lib/sources/watch.js";
import { checkSource } from "#lib/sources/runner.js";
import { createRunWithChecks, effectiveRunState, finishRunIfDone, settleCheck, sweepUnfinishedRuns } from "#lib/sources/runs.js";
import { localDate } from "#lib/time.js";
import { ghJob, makeSource, makeUser, prisma, resetDb, watch } from "./support/db.js";

const TX = { maxWait: 5000, timeout: 30000 };

beforeEach(async () => {
  await resetDb();
  fetchState.jobs = [ghJob(1, { title: "Software Engineer" }), ghJob(2, { title: "Senior Software Engineer" })];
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

async function profileFor(user) {
  await prisma.profile.create({ data: { userId: user.id, titles: ["Software Engineer"], remoteOk: true, profileHash: "h" } });
}

async function rowOf(runId, sourceId) {
  return prisma.checkRunSource.findUnique({ where: { runId_sourceId: { runId, sourceId } } });
}

/** A manual run for one source, in its own transaction (what Check now does, without the finish). */
function manualRun(user, sourceId) {
  return prisma.$transaction((db) => createRunWithChecks({ db, trigger: "MANUAL", localDate: localDate(), sourceIds: [sourceId], requestedById: user.id }), TX);
}

const okResult = { outcome: "OK", jobCount: 2, newCount: 2, closedCount: 0, durationMs: 5, httpStatus: 200 };

describe("ENG-P2-2 the late joiner never stays PENDING", () => {
  it("a run joining while the settle is in flight waits for it, then gets a copy of that item's result", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    const a = await manualRun(u, source.id);
    const w = await claimNext("w"); // RUNNING
    // Hold A's row so the settle stops at its UPDATE, holding W's row lock: a settle in flight.
    let releaseRow;
    const rowHeld = new Promise((r) => (releaseRow = r));
    let rowLocked;
    const locked = new Promise((r) => (rowLocked = r));
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "CheckRunSource" WHERE "runId" = ${a.checkRunId} FOR UPDATE`;
      rowLocked();
      await rowHeld;
    }, TX);
    await locked;
    const settling = settleCheck({ workItemId: w.id, sourceId: source.id, ...okResult });
    await new Promise((r) => setTimeout(r, 200)); // the settle now holds W FOR UPDATE and waits on A's row
    const joining = manualRun(u, source.id); // its FOR SHARE on W waits for the settle
    await new Promise((r) => setTimeout(r, 200));
    releaseRow();
    await holder;
    expect(await settling).toEqual([a.checkRunId]);
    const b = await joining;
    expect(b).toMatchObject({ adopted: 1, enqueued: 0 });
    expect(await rowOf(b.checkRunId, source.id)).toMatchObject({ state: "DONE", workItemId: w.id });
    expect(await prisma.sourceCheck.findFirst({ where: { runId: b.checkRunId } })).toMatchObject({ outcome: "OK", jobCount: 2, newCount: 2, workItemId: w.id });
    expect((await prisma.checkRun.findUnique({ where: { id: b.checkRunId } })).finishedAt).not.toBeNull();
    expect(await prisma.workItem.count({ where: { type: "source.check" } })).toBe(1);
  });

  it("a run that joined first is settled by the check: the settle waits for the joiner's commit", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    const a = await manualRun(u, source.id);
    const w = await claimNext("w");
    let releaseJoin;
    const joinHeld = new Promise((r) => (releaseJoin = r));
    let joined;
    const joinReady = new Promise((r) => (joined = r));
    const joining = prisma.$transaction(async (db) => {
      const r = await createRunWithChecks({ db, trigger: "MANUAL", localDate: localDate(), sourceIds: [source.id], requestedById: u.id });
      joined();
      await joinHeld; // the PENDING row is written but not committed; W is held FOR SHARE
      return r;
    }, TX);
    await joinReady;
    const settling = settleCheck({ workItemId: w.id, sourceId: source.id, ...okResult });
    await new Promise((r) => setTimeout(r, 200));
    releaseJoin();
    const b = await joining;
    expect((await settling).sort()).toEqual([a.checkRunId, b.checkRunId].sort());
    for (const runId of [a.checkRunId, b.checkRunId]) {
      expect(await rowOf(runId, source.id)).toMatchObject({ state: "DONE", workItemId: w.id });
      expect((await prisma.checkRun.findUnique({ where: { id: runId } })).finishedAt).not.toBeNull();
    }
    // Idempotent: a second settle (a retry after a crash) records nothing.
    expect(await settleCheck({ workItemId: w.id, sourceId: source.id, ...okResult })).toEqual([]);
    expect(await prisma.sourceCheck.count({ where: { workItemId: w.id } })).toBe(2);
  });
});

describe("ENG-P2-3 matching is derived from MatchLink + WorkItem.status", () => {
  it("a match item that crashes after its side effect and before complete() never finishes the run early", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    await profileFor(u);
    const r = await createDailyRun({ localDate: "2027-05-20" });
    expect(await runItem(await claimNext("w"), { workerId: "w", handlers: HANDLERS })).toBe("done");
    const m = await claimNext("w");
    expect(m.type).toBe("match.posting");
    await HANDLERS["match.posting"](m, ctx()); // the matches are written…
    expect(await prisma.jobMatch.count({ where: { userId: u.id } })).toBe(2);
    // …and the worker dies before complete(): the item is still RUNNING, so the run is not finished.
    expect(await finishRunIfDone(r.checkRunId)).toBe(false);
    let run = await prisma.checkRun.findUnique({ where: { id: r.checkRunId } });
    expect(run.finishedAt).toBeNull();
    expect(await effectiveRunState(run)).toMatchObject({ matching: "pending" });
    // Stale-lock recovery re-queues it (attempts left); still pending, then the retry finishes the run.
    await prisma.workItem.update({ where: { id: m.id }, data: { lockedAt: new Date(Date.now() - 30 * 60_000) } });
    expect((await recoverStaleLocks()).requeued).toBe(1);
    expect(await finishRunIfDone(r.checkRunId)).toBe(false);
    await drain();
    run = await prisma.checkRun.findUnique({ where: { id: r.checkRunId } });
    expect(run).toMatchObject({ status: "DONE", matching: "done" });
  });

  it("a match.watch that fails for good finishes the run at once (terminal hook); a cancelled one via the sweep", async () => {
    const a = await makeUser();
    const { source } = await makeSource({ status: "PENDING" });
    await watch(a, source);
    await startManualRun({ userId: a.id, sourceIds: [source.id] });
    await drain();
    const probe = async (user) => prisma.workItem.create({
      data: { type: "source.probe", payload: { url: source.url }, status: "DONE", requestedById: user.id, resultJson: { ok: true, platform: source.platform, platformKey: source.platformKey, canonicalUrl: source.url, companyNameGuess: "Acme", jobCount: 2 } },
    });

    const b = await makeUser();
    const failed = await addCompany(b, { probeWorkItemId: (await probe(b)).id }); // its source is skipped: checked recently
    await prisma.workItem.update({ where: { id: failed.matchWorkItemId }, data: { maxAttempts: 1 } });
    const failing = { ...HANDLERS, "match.watch": async () => { throw new WorkError("invalid_input", "boom", { retryable: false }); } };
    const item = await claimNext("w");
    expect(item.id).toBe(failed.matchWorkItemId);
    expect(await runItem(item, { workerId: "w", handlers: failing })).toBe("failed");
    expect((await prisma.checkRun.findUnique({ where: { id: failed.firstCheckRunId } })).finishedAt).not.toBeNull();

    // Stale-lock recovery on the last attempt also runs the hook.
    const c = await makeUser();
    const stale = await addCompany(c, { probeWorkItemId: (await probe(c)).id });
    await prisma.workItem.update({ where: { id: stale.matchWorkItemId }, data: { maxAttempts: 1 } });
    await claimNext("w");
    expect((await recoverStaleLocks({ now: new Date(Date.now() + 30 * 60_000), onFailed: (i, e) => onTerminalFailure(i, e) })).failed).toBe(1);
    expect((await prisma.checkRun.findUnique({ where: { id: stale.firstCheckRunId } })).finishedAt).not.toBeNull();

    const d = await makeUser();
    const cancelled = await addCompany(d, { probeWorkItemId: (await probe(d)).id });
    expect(await cancel(cancelled.matchWorkItemId, d.id)).toBe("cancelled");
    expect((await prisma.checkRun.findUnique({ where: { id: cancelled.firstCheckRunId } })).finishedAt).toBeNull();
    await sweepUnfinishedRuns({ olderThanMs: 0 });
    expect((await prisma.checkRun.findUnique({ where: { id: cancelled.firstCheckRunId } })).finishedAt).not.toBeNull();
  });

  it("a late joiner of a settled, still-RUNNING check inherits that check's match items", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const { source } = await makeSource();
    await watch(a, source);
    await profileFor(a);
    const ra = await manualRun(a, source.id);
    const w = await claimNext("w");
    const result = await HANDLERS["source.check"](w, ctx()); // settled; complete() hasn't run yet
    const m = await prisma.matchLink.findFirst({ where: { checkItemId: w.id } });
    expect(m).not.toBeNull();
    expect((await prisma.checkRun.findUnique({ where: { id: ra.checkRunId } })).finishedAt).toBeNull();

    const rb = await manualRun(b, source.id);
    expect(await rowOf(rb.checkRunId, source.id)).toMatchObject({ state: "DONE", workItemId: w.id });
    const copy = await prisma.sourceCheck.findFirst({ where: { runId: rb.checkRunId } });
    const original = await prisma.sourceCheck.findFirst({ where: { runId: ra.checkRunId } });
    expect(copy).toMatchObject({ outcome: original.outcome, jobCount: original.jobCount, newCount: original.newCount, workItemId: w.id });
    // W's match item is still queued: B waits for it like A does.
    expect(await finishRunIfDone(rb.checkRunId)).toBe(false);
    expect(await effectiveRunState(await prisma.checkRun.findUnique({ where: { id: rb.checkRunId } }))).toMatchObject({ status: "RUNNING", matching: "pending" });

    expect(await complete(w.id, result, { workerId: "w" })).toBe(true);
    await drain();
    for (const id of [ra.checkRunId, rb.checkRunId]) {
      expect(await prisma.checkRun.findUnique({ where: { id } })).toMatchObject({ status: "DONE", matching: "done" });
    }
  });

  it("run rows are bulk-inserted: one row per source, joined, enqueued or skipped", async () => {
    const u = await makeUser();
    const sources = [];
    for (let i = 0; i < 6; i++) sources.push((await makeSource()).source);
    await prisma.companySource.updateMany({ where: { id: { in: [sources[0].id, sources[1].id] } }, data: { lastOkAt: new Date() } });
    const first = await manualRun(u, sources[2].id);
    const r = await prisma.$transaction((db) => createRunWithChecks({ db, trigger: "MANUAL", localDate: localDate(), sourceIds: sources.map((s) => s.id), requestedById: u.id, skipRecentOk: true }), TX);
    expect(r).toMatchObject({ skipped: 2, adopted: 1, enqueued: 3 });
    const rows = await prisma.checkRunSource.findMany({ where: { runId: r.checkRunId } });
    expect(rows).toHaveLength(6);
    expect(rows.filter((x) => x.state === "DONE")).toHaveLength(2);
    const joinedRow = rows.find((x) => x.sourceId === sources[2].id);
    expect(joinedRow.workItemId).toBe((await rowOf(first.checkRunId, sources[2].id)).workItemId);
  });
});

describe("ENG-P2-4 the migration backfills in-flight runs", () => {
  const SQL = readFileSync(new URL("../prisma/migrations/20261203223138_s1_run_sources/migration.sql", import.meta.url), "utf8");
  const backfill = SQL.slice(SQL.indexOf("-- ─── Backfill"))
    .split(/;\s*\n/)
    .map((s) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").trim())
    .filter(Boolean);

  it("gives an unfinished run its DONE and PENDING rows and its match links, and the run then finishes normally", async () => {
    const u = await makeUser();
    await profileFor(u);
    const done = await makeSource();
    const pending = await makeSource({ lastErrorCode: "suspicious_drop", lastErrorDetail: "drop:6->1", status: "NEEDS_ATTENTION" });
    for (const s of [done.source, pending.source]) await watch(u, s);
    // Old-format state: no CheckRunSource rows; the run ids live in payload.runIds.
    const run = await prisma.checkRun.create({ data: { trigger: "SCHEDULED", scheduleKey: "daily:2027-06-01", localDate: "2027-06-01", status: "RUNNING", sourcesTotal: 2, sourcesOk: 1, startedAt: new Date() } });
    const finished = await prisma.checkRun.create({ data: { trigger: "MANUAL", localDate: "2027-06-01", status: "DONE", matching: "done", sourcesTotal: 1, finishedAt: new Date() } });
    const okCheck = await prisma.sourceCheck.create({ data: { runId: run.id, sourceId: done.source.id, outcome: "OK", jobCount: 0 } });
    const legacyItem = await prisma.workItem.create({ data: { type: "source.check", payload: { sourceId: pending.source.id, runIds: [run.id, finished.id] }, dedupeKey: `check:${pending.source.id}`, scheduled: true } });
    const legacyMatch = await prisma.workItem.create({ data: { type: "match.posting", payload: { postingIds: [], runIds: [finished.id, run.id] } } });
    const doneMatch = await prisma.workItem.create({ data: { type: "match.posting", payload: { postingIds: [], runIds: [run.id] }, status: "DONE" } });

    expect(backfill.length).toBe(4);
    for (const statement of backfill) await prisma.$executeRawUnsafe(statement);

    expect(await rowOf(run.id, done.source.id)).toMatchObject({ state: "DONE", sourceCheckId: okCheck.id });
    expect(await rowOf(run.id, pending.source.id)).toMatchObject({ state: "PENDING", workItemId: legacyItem.id });
    expect(await prisma.checkRunSource.count({ where: { runId: finished.id } })).toBe(0);
    expect(await prisma.matchLink.findUnique({ where: { matchItemId: legacyMatch.id } })).toMatchObject({ runId: run.id });
    expect(await prisma.matchLink.findUnique({ where: { matchItemId: doneMatch.id } })).toBeNull();
    expect(await prisma.companySource.findUnique({ where: { id: pending.source.id } })).toMatchObject({ lastDropFrom: 6, lastDropTo: 1 });
    // Re-running the backfill changes nothing.
    for (const statement of backfill) await prisma.$executeRawUnsafe(statement);
    expect(await prisma.checkRunSource.count()).toBe(2);

    // The in-flight run is not "vacuously done", and the new worker finishes it.
    expect(await finishRunIfDone(run.id)).toBe(false);
    await drain();
    const after = await prisma.checkRun.findUnique({ where: { id: run.id } });
    expect(after).toMatchObject({ status: "DONE", matching: "done", sourcesOk: 2 });
    expect(await prisma.jobMatch.count({ where: { userId: u.id } })).toBe(2);
  });
});

describe("ENG-P2-5 daily is derived from the check's runs; S-2 drop columns", () => {
  it("the same drop on 3 daily checks (by workItemId) is accepted on the next one; columns, not text, carry it", async () => {
    const { source } = await makeSource();
    await watch(await makeUser(), source);
    fetchState.jobs = [1, 2, 3, 4, 5, 6].map((i) => ghJob(i));
    await checkSource(source.id);
    fetchState.jobs = [ghJob(1)];
    for (let d = 1; d <= 4; d++) {
      const r = await createDailyRun({ localDate: `2027-08-0${d}` });
      const item = await prisma.checkRunSource.findFirst({ where: { runId: r.checkRunId } });
      const res = await checkSource(source.id, { workItemId: item.workItemId });
      expect(res.outcome).toBe(d < 4 ? "SUSPICIOUS" : "OK");
      if (d < 4) expect(await prisma.companySource.findUnique({ where: { id: source.id } })).toMatchObject({ lastDropFrom: 6, lastDropTo: 1, sameDropStreak: d });
      await prisma.workItem.updateMany({ where: { id: item.workItemId }, data: { status: "DONE" } });
    }
  });

  it("a manual check (its item serves only a MANUAL run) never advances the streak", async () => {
    const u = await makeUser();
    const { source } = await makeSource({ lastJobCount: 6, lastErrorCode: "suspicious_drop", lastDropFrom: 6, lastDropTo: 1, sameDropStreak: 1 });
    fetchState.jobs = [ghJob(1)];
    const r = await manualRun(u, source.id);
    const item = await rowOf(r.checkRunId, source.id);
    expect((await checkSource(source.id, { workItemId: item.workItemId })).outcome).toBe("SUSPICIOUS");
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).sameDropStreak).toBe(1);
  });
});
