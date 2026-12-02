// Work queue, worker loop and scheduler against the real test database (Brief v1 changes 17, 24, 25, 28, 33).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("#lib/alerts.js", () => ({ alertError: vi.fn(async () => ({})), alertEvent: vi.fn(async () => ({})) }));

const prisma = (await import("#lib/db.js")).default;
const queue = await import("#lib/jobs/queue.js");
const { runItem, runWorker, pendingMigrations, writeHeartbeat, WAITING_VERSION } = await import("#lib/jobs/worker.js");
const { createScheduler } = await import("#lib/jobs/scheduler.js");
const { resetDatabase, snapshotEnv, authEnv } = await import("./platform-helpers.js");
const { staleLockMs } = await import("#lib/timeouts.js");

let restore;
beforeEach(async () => {
  restore = snapshotEnv();
  authEnv();
  await resetDatabase();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  restore();
  vi.restoreAllMocks();
});

async function user(name) {
  return prisma.user.create({ data: { email: `${name}@example.com`, canonicalEmail: `${name}@example.com` } });
}

describe("enqueue dedupe is active-only (Brief v1 change 24)", () => {
  it("returns the active item for the same key, and allows a new one once it finished", async () => {
    const a = await queue.enqueue("source.check", { sourceId: "s1" }, { dedupeKey: "check:s1", scheduled: true });
    const b = await queue.enqueue("source.check", { sourceId: "s1" }, { dedupeKey: "check:s1", scheduled: true });
    expect(b).toEqual({ id: a.id, deduped: true });
    // Raw SQL must write UTC like Prisma does, whatever the DB session time zone.
    const row = await prisma.workItem.findUnique({ where: { id: a.id } });
    expect(Math.abs(row.createdAt.getTime() - Date.now())).toBeLessThan(60_000);
    expect(Math.abs(row.runAfter.getTime() - Date.now())).toBeLessThan(60_000);
    const claimed = await queue.claimNext("w1");
    await queue.complete(claimed.id, { ok: true }, { workerId: "w1" });
    const c = await queue.enqueue("source.check", { sourceId: "s1" }, { dedupeKey: "check:s1", scheduled: true });
    expect(c.deduped).toBe(false);
    expect(c.id).not.toBe(a.id);
  });

  it("concurrent enqueues with one key create one row", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => queue.enqueue("maintenance.purge", {}, { dedupeKey: "purge:2026-11-27", scheduled: true })));
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await prisma.workItem.count()).toBe(1);
  });

  it("caps active user-requested work at 10 per user (→ too_many_active_work)", async () => {
    const u = await user("busy");
    for (let i = 0; i < 10; i += 1) await queue.enqueue("source.probe", { url: `https://x/${i}` }, { requestedById: u.id });
    await expect(queue.enqueue("source.probe", {}, { requestedById: u.id })).rejects.toMatchObject({ code: "too_many_active_work" });
    // Follow-up work a handler enqueues on the user's behalf is not capped.
    await expect(queue.enqueue("match.watch", {}, { requestedById: u.id, userInitiated: false })).resolves.toMatchObject({ deduped: false });
  });
});

describe("claim, results and recovery (Brief v1 change 28)", () => {
  it("claim increments attempts and only the locking worker can write a result", async () => {
    const { id } = await queue.enqueue("source.probe", { url: "u" });
    const item = await queue.claimNext("w1");
    expect(item).toMatchObject({ id, status: "RUNNING", lockedBy: "w1", attempts: 1 });
    expect(await queue.claimNext("w2")).toBeNull();
    expect(await queue.complete(id, { x: 1 }, { workerId: "w2" })).toBe(false);
    expect(await queue.complete(id, { x: 1 }, { workerId: "w1" })).toBe(true);
    expect((await prisma.workItem.findUnique({ where: { id } })).status).toBe("DONE");
  });

  it("orders by priority, then round-robin by user", async () => {
    const [a, b] = [await user("a"), await user("b")];
    await queue.enqueue("match.posting", {}, { requestedById: a.id, userInitiated: false });
    for (let i = 0; i < 3; i += 1) await queue.enqueue("source.probe", { i }, { requestedById: a.id });
    await queue.enqueue("source.probe", { i: "b" }, { requestedById: b.id });
    const first = await queue.claimNext("w");
    expect(first.requestedById).toBe(a.id);
    const second = await queue.claimNext("w");
    expect(second.requestedById).toBe(b.id); // a already has one running
    expect((await queue.claimNext("w")).type).toBe("source.probe");
  });

  it("the reserved slot claims scheduled work only", async () => {
    await queue.enqueue("source.probe", {}, { requestedById: (await user("p")).id });
    expect(await queue.claimNext("w", { scheduledOnly: true })).toBeNull();
    await queue.enqueue("source.check", {}, { scheduled: true, dedupeKey: "check:x" });
    expect((await queue.claimNext("w", { scheduledOnly: true })).type).toBe("source.check");
  });

  it("fail retries with backoff while attempts remain, then FAILED", async () => {
    const { id } = await queue.enqueue("source.check", {}, { maxAttempts: 2 });
    await queue.claimNext("w");
    expect(await queue.fail(id, { code: "source_timeout", message: "Timed out", retryable: true }, { workerId: "w" })).toBe("retrying");
    const row = await prisma.workItem.findUnique({ where: { id } });
    expect(row.status).toBe("QUEUED");
    expect(row.runAfter.getTime()).toBeGreaterThan(Date.now() + 20_000);
    await prisma.workItem.update({ where: { id }, data: { runAfter: new Date() } });
    await queue.claimNext("w");
    expect(await queue.fail(id, { code: "source_timeout", message: "Timed out", retryable: true }, { workerId: "w" })).toBe("failed");
    expect((await prisma.workItem.findUnique({ where: { id } })).errorCode).toBe("source_timeout");
  });

  it("recovers stale locks: re-queues, or fails at maxAttempts", async () => {
    const a = await queue.enqueue("source.check", {}, { maxAttempts: 2 });
    const b = await queue.enqueue("source.probe", {}, { maxAttempts: 1 });
    await queue.claimNext("dead");
    await queue.claimNext("dead");
    const old = new Date(Date.now() - staleLockMs("source.check") - 1000);
    await prisma.workItem.updateMany({ data: { lockedAt: old } });
    const out = await queue.recoverStaleLocks();
    expect(out).toEqual({ requeued: 1, failed: 1 });
    expect((await prisma.workItem.findUnique({ where: { id: a.id } })).status).toBe("QUEUED");
    expect((await prisma.workItem.findUnique({ where: { id: b.id } })).errorCode).toBe("work_timeout");
  });

  it("getForUser and cancel are owner-scoped", async () => {
    const [a, b] = [await user("own"), await user("other")];
    const { id } = await queue.enqueue("source.probe", {}, { requestedById: a.id });
    expect(await queue.getForUser(id, b.id, false)).toBeNull();
    expect(await queue.getForUser(id, b.id, true)).not.toBeNull();
    expect(await queue.cancel(id, b.id)).toBe("not_found");
    expect(await queue.cancel(id, a.id)).toBe("cancelled");
    expect(await queue.cancel(id, a.id)).toBe("finished");
  });
});

describe("worker", () => {
  async function claimOne(type, payload = {}) {
    await queue.enqueue(type, payload);
    return queue.claimNext("w");
  }

  it("runs a handler and stores its result", async () => {
    const item = await claimOne("source.probe");
    const out = await runItem(item, { workerId: "w", handlers: { "source.probe": async (_i, ctx) => { await ctx.progress({ step: 1 }); return { ok: true }; } } });
    expect(out).toBe("done");
    expect((await prisma.workItem.findUnique({ where: { id: item.id } })).resultJson).toEqual({ ok: true });
  });

  it("an expected WorkError becomes the item's error; an unexpected throw is work_failed", async () => {
    const item = await claimOne("source.probe");
    await runItem(item, { workerId: "w", handlers: { "source.probe": async () => { throw new queue.WorkError("not_found_or_empty", "We found no open roles.", { retryable: false }); } } });
    expect(await prisma.workItem.findUnique({ where: { id: item.id } })).toMatchObject({ status: "FAILED", errorCode: "not_found_or_empty" });
    const other = await claimOne("match.posting");
    await runItem(other, { workerId: "w", handlers: { "match.posting": async () => { throw new Error("boom"); } } });
    expect(await prisma.workItem.findUnique({ where: { id: other.id } })).toMatchObject({ status: "QUEUED", errorCode: "work_failed" });
  });

  it("a missing handler fails retryably with no_handler", async () => {
    const item = await claimOne("source.check");
    expect(await runItem(item, { workerId: "w", handlers: {} })).toBe("retrying");
  });

  it("aborts the handler's signal at the item's deadline", async () => {
    const item = await claimOne("source.probe");
    item.lockedAt = new Date(Date.now() - 29_950); // 30 s timeout, counted from claim
    let aborted = false;
    await runItem(item, { workerId: "w", handlers: { "source.probe": (_i, ctx) => new Promise((resolve) => ctx.signal.addEventListener("abort", () => { aborted = true; resolve({}); })) } });
    expect(aborted).toBe(true);
    expect((await prisma.workItem.findUnique({ where: { id: item.id } })).errorCode).toBe("work_timeout");
  });

  it("waits for migrations, then works, and re-queues on shutdown", async () => {
    expect(await pendingMigrations()).toEqual([]);
    await queue.enqueue("source.probe", {});
    const controller = new AbortController();
    let started;
    const handlerStarted = new Promise((r) => (started = r));
    const handlers = { "source.probe": (_i, ctx) => { started(); return new Promise((resolve) => ctx.signal.addEventListener("abort", () => resolve({}))); } };
    const run = runWorker({ workerId: "wt", version: "test", concurrency: 2, signal: controller.signal, handlers, scheduler: { tick: async () => ({}) } });
    await handlerStarted;
    expect((await prisma.workerHeartbeat.findUnique({ where: { id: "wt" } })).version).toBe("test");
    controller.abort();
    expect(await run).toEqual({ requeued: 1 });
    expect((await prisma.workItem.findFirst()).status).toBe("QUEUED");
  });

  it("writes the waiting_for_migrations heartbeat version", async () => {
    await writeHeartbeat("w-wait", WAITING_VERSION);
    expect((await prisma.workerHeartbeat.findUnique({ where: { id: "w-wait" } })).version).toBe("waiting_for_migrations");
  });
});

describe("scheduler tick (decision 11)", () => {
  const at = (iso) => new Date(iso);

  it("creates the daily run once, at or after 06:00 Pacific, inside a transaction", async () => {
    const createDailyRun = vi.fn(async ({ localDate, tx }) => {
      const run = await tx.checkRun.create({ data: { trigger: "SCHEDULED", scheduleKey: `daily:${localDate}`, localDate } });
      return { checkRunId: run.id, created: true, localDate };
    });
    const enqueueMaintenance = vi.fn(async () => {});
    const s = createScheduler({ hooks: { createDailyRun, enqueueMaintenance } });
    expect((await s.tick(at("2027-03-15T12:59:00Z"))).dailyRun).toBe("not_yet"); // 05:59 PDT
    expect((await s.tick(at("2027-03-15T13:00:00Z"))).dailyRun).toBe("created"); // 06:00 PDT
    expect((await s.tick(at("2027-03-15T13:01:00Z"))).dailyRun).toBe("exists");
    expect(createDailyRun).toHaveBeenCalledTimes(1);
    expect(createDailyRun.mock.calls[0][0].localDate).toBe("2027-03-15");
    expect(enqueueMaintenance).toHaveBeenCalledTimes(1);
    // A run deleted by hand is re-created on the next tick (QA round-1 note).
    await prisma.checkRun.deleteMany({ where: { scheduleKey: "daily:2027-03-15" } });
    expect((await s.tick(at("2027-03-15T13:02:00Z"))).dailyRun).toBe("created");
  });

  it("two schedulers both call the idempotent hook; a hook error is logged, not thrown", async () => {
    const createDailyRun = vi.fn().mockResolvedValueOnce({ created: true }).mockResolvedValueOnce({ created: false });
    const hooks = { createDailyRun, enqueueMaintenance: async () => {} };
    const [a, b] = await Promise.all([createScheduler({ hooks }).tick(at("2027-11-08T15:00:00Z")), createScheduler({ hooks }).tick(at("2027-11-08T15:00:00Z"))]);
    expect([a.dailyRun, b.dailyRun].sort()).toEqual(["created", "exists"]);
    const failing = createScheduler({ hooks: { createDailyRun: async () => { throw new Error("db down"); } } });
    expect((await failing.tick(at("2027-11-08T15:00:00Z"))).dailyRun).toBe("skipped");
  });

  it("skips quietly when Features' hooks are missing", async () => {
    const s = createScheduler({ hooks: {} });
    expect(await s.tick(at("2027-11-08T15:00:00Z"))).toEqual({ dailyRun: "skipped", maintenance: "skipped" });
  });
});
