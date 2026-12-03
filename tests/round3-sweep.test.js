// R3-9 ENG-R2L-2/3: the sweep repairs runs whose check items are terminal as soon as no live
// worker can still hold them (the shortest stale-lock time), not only after 30 minutes. The
// forced finish of a run with missing checks keeps the 30-minute gate.
import { beforeEach, describe, expect, it } from "vitest";
import { sweepUnfinishedRuns } from "#lib/sources/runs.js";
import { RUN_SWEEP_AGE_MS, shortestStaleLockMs } from "#lib/timeouts.js";
import { localDate } from "#lib/time.js";
import { makeSource, prisma, resetDb } from "./support/db.js";

beforeEach(async () => {
  await resetDb();
});

async function runAged(ms, { sourcesTotal = 1 } = {}) {
  const at = new Date(Date.now() - ms);
  return prisma.checkRun.create({ data: { trigger: "MANUAL", localDate: localDate(), status: "RUNNING", sourcesTotal, createdAt: at, startedAt: at } });
}

describe("R3-9 sweep timing (ENG-R2L-2)", () => {
  it("a 5-minute-old run whose check item FAILED without recording is repaired and finished now", async () => {
    expect(shortestStaleLockMs()).toBeLessThan(5 * 60_000);
    const { source } = await makeSource();
    const run = await runAged(5 * 60_000);
    const item = await prisma.workItem.create({ data: { type: "source.check", payload: { sourceId: source.id }, status: "FAILED", errorCode: "work_timeout", finishedAt: new Date() } });
    await prisma.checkRunSource.create({ data: { runId: run.id, sourceId: source.id, workItemId: item.id } });
    const out = await sweepUnfinishedRuns();
    expect(out.repaired).toBe(1);
    expect(await prisma.sourceCheck.findFirst({ where: { runId: run.id } })).toMatchObject({ outcome: "FAILED", errorCode: "timeout" });
    expect((await prisma.checkRun.findUnique({ where: { id: run.id } })).finishedAt).not.toBeNull();
  });

  it("a young run with a missing check and no items is not force-finished before 30 minutes", async () => {
    const young = await runAged(5 * 60_000);
    const old = await runAged(RUN_SWEEP_AGE_MS + 60_000);
    await sweepUnfinishedRuns();
    expect((await prisma.checkRun.findUnique({ where: { id: young.id } })).finishedAt).toBeNull();
    expect((await prisma.checkRun.findUnique({ where: { id: old.id } })).finishedAt).not.toBeNull();
  });

  it("a run newer than the stale-lock time is left alone (a worker may still hold its item)", async () => {
    const { source } = await makeSource();
    const run = await runAged(10_000);
    const item = await prisma.workItem.create({ data: { type: "source.check", payload: { sourceId: source.id }, status: "FAILED", errorCode: "server_error", finishedAt: new Date() } });
    await prisma.checkRunSource.create({ data: { runId: run.id, sourceId: source.id, workItemId: item.id } });
    expect((await sweepUnfinishedRuns()).repaired).toBe(0);
  });
});
