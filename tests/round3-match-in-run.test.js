// R3-1 (ENG-R2L-1, ENG-R2L-6): the watcher's match.watch is enqueued in the same transaction that
// creates the run, so a run is never finished before the new watcher's matching. Replaces the
// round-2 `holdForMatch` test with the real flow: addCompany → source.check handler → match.watch
// handler, on the real test DB.
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchState = vi.hoisted(() => ({ jobs: [] }));
// The race window of the round-2 code: something that runs between the run's commit and a
// match.watch enqueue made outside that transaction.
const race = vi.hoisted(() => ({ beforeOutsideMatchEnqueue: null }));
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
vi.mock("#lib/jobs/queue.js", async (orig) => {
  const real = await orig();
  return {
    ...real,
    enqueue: vi.fn(async (type, payload, options = {}) => {
      if (type === "match.watch" && !options.tx && race.beforeOutsideMatchEnqueue) {
        const fn = race.beforeOutsideMatchEnqueue;
        race.beforeOutsideMatchEnqueue = null;
        await fn();
      }
      return real.enqueue(type, payload, options);
    }),
  };
});

import { HANDLERS } from "#lib/jobs/handlers/index.js";
import { claimNext } from "#lib/jobs/queue.js";
import { runItem } from "#lib/jobs/worker.js";
import { addCompany, addCompanySource } from "#lib/companies/service.js";
import { replaceSource, startManualRun } from "#lib/sources/watch.js";
import { createRunWithChecks, sweepUnfinishedRuns } from "#lib/sources/runs.js";
import { localDate } from "#lib/time.js";
import { getCheckRun } from "#lib/tracking/today.js";
import { ghJob, makeSource, makeUser, prisma, resetDb, watch } from "./support/db.js";

beforeEach(async () => {
  await resetDb();
  fetchState.jobs = [ghJob(1, { title: "Software Engineer" }), ghJob(2, { title: "Senior Software Engineer" })];
  race.beforeOutsideMatchEnqueue = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function drain() {
  for (let i = 0; i < 100; i++) {
    const item = await claimNext("w");
    if (!item) return;
    await runItem(item, { workerId: "w", handlers: HANDLERS });
  }
}

async function probeFor(user, source) {
  return prisma.workItem.create({
    data: { type: "source.probe", payload: { url: source.url }, status: "DONE", requestedById: user.id, resultJson: { ok: true, platform: source.platform, platformKey: source.platformKey, canonicalUrl: source.url, companyNameGuess: "Acme", jobCount: 2 } },
  });
}

async function profileFor(user) {
  await prisma.profile.create({ data: { userId: user.id, titles: ["Software Engineer"], remoteOk: true, profileHash: "h" } });
}

/** User A watches a source whose 2 postings were stored by an earlier check. */
async function sharedSource() {
  const a = await makeUser();
  const { source } = await makeSource({ status: "PENDING" });
  await watch(a, source);
  await startManualRun({ userId: a.id, sourceIds: [source.id] });
  await drain();
  expect(await prisma.jobPosting.count({ where: { sourceId: source.id } })).toBe(2);
  return { a, source };
}

describe("R3-1 the watcher's match.watch is part of the run", () => {
  it("(a) every source skipped as checked recently: the run waits for the real match.watch", async () => {
    const { source } = await sharedSource(); // lastOkAt is now: B's check is skipped
    const b = await makeUser();
    await profileFor(b);
    const out = await addCompany(b, { probeWorkItemId: (await probeFor(b, source)).id });
    const runId = out.firstCheckRunId;
    expect(await prisma.sourceCheck.findFirst({ where: { runId } })).toMatchObject({ outcome: "SKIPPED" });
    let run = await prisma.checkRun.findUnique({ where: { id: runId } });
    expect(run.finishedAt).toBeNull();
    const item = await prisma.workItem.findUnique({ where: { id: out.matchWorkItemId } });
    expect(item).toMatchObject({ type: "match.watch", status: "QUEUED" });
    expect(await prisma.matchLink.findUnique({ where: { matchItemId: item.id } })).toMatchObject({ runId });

    await drain();
    run = await prisma.checkRun.findUnique({ where: { id: runId } });
    expect(run).toMatchObject({ status: "DONE", matching: "done" });
    expect(await prisma.jobMatch.count({ where: { userId: b.id } })).toBe(2);
    // R3-3 (QA-R2-1): "Found {n} roles" is the board's open-role count, not postings new to the database.
    expect(await getCheckRun(b, runId)).toMatchObject({ newPostings: 0, rolesFound: 2, myNewMatches: 2 });
  });

  it("(b) the run adopts an already-running check that finishes first: still not finished until match.watch is done", async () => {
    const { a, source } = await sharedSource();
    await prisma.companySource.update({ where: { id: source.id }, data: { lastOkAt: new Date(Date.now() - 60 * 60 * 1000) } });
    await startManualRun({ userId: a.id, sourceIds: [source.id] });
    const running = await claimNext("w"); // A's check is RUNNING when B adds the company
    expect(running.type).toBe("source.check");

    const b = await makeUser();
    await profileFor(b);
    let checkFinished = false;
    const finishCheck = async () => {
      if (checkFinished) return;
      checkFinished = true;
      await runItem(running, { workerId: "w", handlers: HANDLERS });
    };
    // If the match.watch were enqueued after the run's transaction, the adopted check would finish here.
    race.beforeOutsideMatchEnqueue = finishCheck;
    const out = await addCompany(b, { probeWorkItemId: (await probeFor(b, source)).id });
    const runId = out.firstCheckRunId;
    expect(await prisma.checkRunSource.findUnique({ where: { runId_sourceId: { runId, sourceId: source.id } } })).toMatchObject({ workItemId: running.id });
    await finishCheck(); // the adopted check records B's run before B's match.watch runs

    let run = await prisma.checkRun.findUnique({ where: { id: runId } });
    expect(await prisma.sourceCheck.count({ where: { runId, outcome: "OK" } })).toBe(1);
    expect(run.finishedAt).toBeNull();
    expect(run.matching).toBe("pending");

    await drain();
    run = await prisma.checkRun.findUnique({ where: { id: runId } });
    expect(run).toMatchObject({ status: "DONE", matching: "done" });
    expect(await prisma.jobMatch.count({ where: { userId: b.id } })).toBe(2);
    expect(await getCheckRun(b, runId)).toMatchObject({ newPostings: 0, rolesFound: 2 });
  });

  it("addCompanySource and replaceSource also enqueue the match.watch with the run", async () => {
    const { source } = await sharedSource();
    const b = await makeUser();
    const other = await makeSource({ platformKey: "acme-two" });
    await prisma.companySource.update({ where: { id: other.source.id }, data: { companyId: source.companyId, lastOkAt: new Date() } });
    await watch(b, source);
    const added = await addCompanySource(b, source.companyId, { probeWorkItemId: (await probeFor(b, other.source)).id });
    const addedItem = await prisma.workItem.findUnique({ where: { id: added.matchWorkItemId } });
    expect(await prisma.matchLink.findUnique({ where: { matchItemId: addedItem.id } })).toMatchObject({ runId: added.firstCheckRunId });
    expect((await prisma.checkRun.findUnique({ where: { id: added.firstCheckRunId } })).finishedAt).toBeNull();

    const third = await makeSource({ platformKey: "acme-three" });
    await prisma.companySource.update({ where: { id: third.source.id }, data: { companyId: source.companyId, lastOkAt: new Date() } });
    const replaced = await replaceSource(b, other.source.id, (await probeFor(b, third.source)).id);
    const replacedItem = await prisma.workItem.findUnique({ where: { id: replaced.matchWorkItemId } });
    expect(await prisma.matchLink.findUnique({ where: { matchItemId: replacedItem.id } })).toMatchObject({ runId: replaced.checkRunId });
    expect((await prisma.checkRun.findUnique({ where: { id: replaced.checkRunId } })).finishedAt).toBeNull();
    await drain();
    for (const id of [added.firstCheckRunId, replaced.checkRunId]) {
      expect((await prisma.checkRun.findUnique({ where: { id } })).matching).toBe("done");
    }
  });

  it("a run with no match item and every source skipped finishes at once", async () => {
    const user = await makeUser();
    const { source } = await makeSource({ lastOkAt: new Date(), status: "OK" });
    const { checkRunId } = await prisma.$transaction((db) => createRunWithChecks({ db, trigger: "MANUAL", localDate: localDate(), sourceIds: [source.id], requestedById: user.id, skipRecentOk: true }));
    expect((await prisma.checkRun.findUnique({ where: { id: checkRunId } })).finishedAt).not.toBeNull();
  });

  it("a cancelled match.watch never holds the run: the sweep finishes it", async () => {
    const { source } = await sharedSource();
    const b = await makeUser();
    const out = await addCompany(b, { probeWorkItemId: (await probeFor(b, source)).id });
    await prisma.workItem.update({ where: { id: out.matchWorkItemId }, data: { status: "CANCELLED", finishedAt: new Date() } });
    await sweepUnfinishedRuns({ olderThanMs: 0 });
    expect((await prisma.checkRun.findUnique({ where: { id: out.firstCheckRunId } })).finishedAt).not.toBeNull();
  });
});
