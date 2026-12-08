// Sources review, wave 2:
// R8, a generic-page `source.check` gets the 120 s AI deadline (GENERIC_AI_CHECK_MS) instead of the
//   type's 60 s, in the worker's handler deadline and in stale-lock recovery alike;
// R9, `maintenance.purge` deletes AiMatchCache rows older than 30 days.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { claimNext, itemTimeoutMs, recoverStaleLocks } from "#lib/jobs/queue.js";
import { runItem } from "#lib/jobs/worker.js";
import { purgeHandler } from "#lib/jobs/handlers/purge.js";
import { startManualRun } from "#lib/sources/watch.js";
import { GENERIC_AI_CHECK_MS, STALE_LOCK_GRACE_MS, workTimeoutMs } from "#lib/timeouts.js";
import { makeSource, makeUser, prisma, resetDb } from "./support/db.js";

beforeEach(async () => {
  await resetDb();
  await prisma.aiMatchCache.deleteMany({});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const SECOND = 1000;

async function genericAndGreenhouseChecks() {
  const u = await makeUser();
  const { source: generic } = await makeSource({ platform: "GENERIC_HTML", platformKey: "careers.example.org/jobs", url: "https://careers.example.org/jobs" });
  const { source: gh } = await makeSource();
  await startManualRun({ userId: u.id, sourceIds: [generic.id, gh.id] });
  const items = await prisma.workItem.findMany({ where: { type: "source.check" } });
  return {
    genericItem: items.find((i) => i.payload.sourceId === generic.id),
    ghItem: items.find((i) => i.payload.sourceId === gh.id),
  };
}

describe("R8 generic-page checks get the 120 s deadline", () => {
  it("is marked when enqueued, and only for GENERIC_HTML sources", async () => {
    const { genericItem, ghItem } = await genericAndGreenhouseChecks();
    expect(genericItem.payload.generic).toBe(true);
    expect(ghItem.payload.generic).toBeUndefined();
    expect(itemTimeoutMs(genericItem)).toBe(GENERIC_AI_CHECK_MS);
    expect(GENERIC_AI_CHECK_MS).toBeGreaterThan(workTimeoutMs("source.check"));
    expect(itemTimeoutMs(ghItem)).toBe(workTimeoutMs("source.check"));
    // Only a source.check can claim it.
    expect(itemTimeoutMs({ type: "match.watch", payload: { generic: true } })).toBe(workTimeoutMs("match.watch"));
  });

  it("the handler's deadline is 120 s from claim for a generic page, 60 s otherwise", async () => {
    await genericAndGreenhouseChecks();
    const seen = new Map();
    const handlers = { "source.check": async (item, ctx) => { seen.set(item.payload.generic === true, ctx.deadlineAt - new Date(item.lockedAt).getTime()); return {}; } };
    for (let i = 0; i < 2; i += 1) await runItem(await claimNext("w"), { workerId: "w", handlers });
    expect(seen.get(true)).toBe(GENERIC_AI_CHECK_MS);
    expect(seen.get(false)).toBe(workTimeoutMs("source.check"));
  });

  it("stale-lock recovery leaves a running generic extraction alone past 60 s + grace, and takes it back after 120 s + grace", async () => {
    await genericAndGreenhouseChecks();
    const a = await claimNext("w");
    const b = await claimNext("w");
    const lockedAt = new Date(Date.now() - 1000);
    await prisma.workItem.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { lockedAt } });
    const status = async (generic) => (await prisma.workItem.findMany({ where: { type: "source.check" } })).find((i) => (i.payload.generic === true) === generic).status;

    // Past the plain check's stale age: the Greenhouse check is re-queued, the generic one keeps running.
    const mid = new Date(lockedAt.getTime() + workTimeoutMs("source.check") + STALE_LOCK_GRACE_MS + 5 * SECOND);
    expect(await recoverStaleLocks({ now: mid })).toEqual({ requeued: 1, failed: 0 });
    expect(await status(false)).toBe("QUEUED");
    expect(await status(true)).toBe("RUNNING");

    const late = new Date(lockedAt.getTime() + GENERIC_AI_CHECK_MS + STALE_LOCK_GRACE_MS + 5 * SECOND);
    expect(await recoverStaleLocks({ now: late })).toEqual({ requeued: 1, failed: 0 });
    expect(await status(true)).toBe("QUEUED");
  });
});

describe("R9 maintenance.purge clears the AI match cache", () => {
  it("deletes rows older than 30 days and keeps newer ones", async () => {
    const row = (key, daysAgo) => ({ postingContentHash: key, profileHash: "p", model: "m", promptVersion: "v1", resultJson: { fit: 1 }, createdAt: new Date(Date.now() - daysAgo * 86_400_000) });
    await prisma.aiMatchCache.createMany({ data: [row("old", 31), row("older", 90), row("fresh", 29), row("new", 0)] });
    const out = await purgeHandler({}, {});
    expect(out.aiMatchCache).toBe(2);
    expect((await prisma.aiMatchCache.findMany({ select: { postingContentHash: true } })).map((r) => r.postingContentHash).sort()).toEqual(["fresh", "new"]);
  });
});
