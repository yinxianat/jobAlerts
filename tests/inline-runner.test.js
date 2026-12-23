// Skill Mall in-process runner (owner report 2026-12-22: Railway worker kept failing to start, blocking every talk,
// prep and sample). The web process now picks up `mall.avatars`, `mall.prep` and `mall.talk` work items itself. The
// standalone worker still owns everything else. These tests cover: the claim filter only takes mall types, a claim
// runs the right handler, concurrent claims can't take the same item, the ensure gate skips Vitest, and inline-runner
// heartbeats are hidden from the admin's standalone-worker status check.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { INLINE_RUNNER_TYPES, INLINE_WORKER_PREFIX, _stopInlineRunner, claimInline, ensureInlineRunner, runOneInline } from "#lib/jobs/inline-runner.js";
import { HANDLERS } from "#lib/jobs/handlers/index.js";
import { getWorkerStatus } from "#lib/admin/diagnostics.js";
import { writeHeartbeat } from "#lib/jobs/worker.js";
import { TALK_WORK_TYPE } from "#lib/mall/talk.js";
import { PREP_WORK_TYPE } from "#lib/mall/prep.js";
import { AVATARS_WORK_TYPE } from "#lib/mall/avatars.js";
import { makeUser, prisma, resetDb } from "./support/db.js";

const savedEnv = {};
beforeEach(async () => {
  await resetDb();
  await prisma.$executeRawUnsafe('TRUNCATE "AiCall" CASCADE');
  await prisma.workerHeartbeat.deleteMany();
  for (const k of ["AI_MOCK", "ANTHROPIC_API_KEY"]) savedEnv[k] = process.env[k];
  process.env.AI_MOCK = "1";
  process.env.ANTHROPIC_API_KEY = "test-key";
});
afterEach(async () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await _stopInlineRunner();
});

const user = () => makeUser({ aiDailyBudgetCents: 500 });
const putItem = (type, payload = {}, extra = {}) => prisma.workItem.create({ data: { type, payload, status: "QUEUED", ...extra } });

describe("inline runner: claim", () => {
  it("claims exactly the Skill Mall types, one at a time, in priority then created-at order", async () => {
    expect([...INLINE_RUNNER_TYPES]).toEqual(["mall.avatars", "mall.prep", "mall.talk"]);
    await putItem("match.posting", {}, { priority: 1, createdAt: new Date("2026-01-01") });
    await putItem("source.check", {}, { priority: 1, createdAt: new Date("2026-01-01") });
    const a = await putItem(TALK_WORK_TYPE, { which: "first" }, { priority: 2, createdAt: new Date("2026-01-01") });
    const b = await putItem(PREP_WORK_TYPE, { which: "second" }, { priority: 2, createdAt: new Date("2026-01-02") });
    const c = await putItem(AVATARS_WORK_TYPE, { which: "third" }, { priority: 1, createdAt: new Date("2026-01-03") });

    const got1 = await claimInline("test:w1");
    expect(got1.id).toBe(c.id); // priority 1 wins
    expect(got1.status).toBe("RUNNING");
    expect(got1.attempts).toBe(1);

    const got2 = await claimInline("test:w1");
    expect(got2.id).toBe(a.id); // priority 2, earliest createdAt

    const got3 = await claimInline("test:w1");
    expect(got3.id).toBe(b.id);

    // Everything claimable is gone; the match.posting and source.check are still QUEUED (not for inline).
    expect(await claimInline("test:w1")).toBeNull();
    expect(await prisma.workItem.count({ where: { status: "QUEUED" } })).toBe(2);
  });

  it("two runners can't claim the same item (FOR UPDATE SKIP LOCKED)", async () => {
    await putItem(TALK_WORK_TYPE, { only: 1 });
    const [a, b] = await Promise.all([claimInline("test:a"), claimInline("test:b")]);
    const got = [a, b].filter(Boolean);
    expect(got).toHaveLength(1);
    expect(got[0].lockedBy).toMatch(/^test:[ab]$/);
  });

  it("doesn't claim items whose runAfter is in the future (backoff)", async () => {
    await putItem(TALK_WORK_TYPE, {}, { runAfter: new Date(Date.now() + 60_000) });
    expect(await claimInline("test:w1")).toBeNull();
  });
});

describe("inline runner: run a job", () => {
  it("runOneInline claims a queued mall.talk and processes it", async () => {
    const u = await user();
    const room = await prisma.talkRoom.create({ data: { userId: u.id, name: "Fintech", industry: "Fintech", product: "ATM network" } });
    const talk = await prisma.talk.create({ data: { roomId: room.id, userId: u.id, localDate: "2026-12-22", topic: "The hardest question I got", status: "generating", job: { mode: "start" } } });
    const item = await putItem(TALK_WORK_TYPE, { userId: u.id, talkId: talk.id }, { dedupeKey: `talk:${talk.id}`, requestedById: u.id });

    const processed = await runOneInline({ workerId: `${INLINE_WORKER_PREFIX}1:test`, handlers: HANDLERS });
    expect(processed?.id).toBe(item.id);
    expect(await prisma.workItem.findUnique({ where: { id: item.id }, select: { status: true } })).toEqual({ status: "DONE" });
    const after = await prisma.talk.findUnique({ where: { id: talk.id } });
    expect(after.status).toBe("ready");
    expect(after.messages).toHaveLength(6);
  });

  it("runOneInline returns null when there's nothing to claim", async () => {
    expect(await runOneInline({ workerId: `${INLINE_WORKER_PREFIX}empty`, handlers: HANDLERS })).toBeNull();
  });
});

describe("inline runner: ensure gate and admin visibility", () => {
  it("ensureInlineRunner is a no-op under Vitest, so unit tests don't spin a loop in the shared DB", () => {
    expect(process.env.VITEST).toBeTruthy();
    expect(ensureInlineRunner()).toBeNull();
  });

  it("getWorkerStatus ignores web-inline heartbeats and reports the standalone worker's real state", async () => {
    await writeHeartbeat(`${INLINE_WORKER_PREFIX}1:test`, "web");
    expect((await getWorkerStatus()).state).toBe("never_seen");
    await writeHeartbeat("standalone:1:test", "v1");
    expect((await getWorkerStatus()).state).toBe("ok");
  });
});
