// R3-4 (PO-R2-2) server copy on Today: before today's scheduled run has happened, a transient
// flag from yesterday's check must not say "today".
import { beforeEach, describe, expect, it } from "vitest";
import { getToday } from "#lib/tracking/today.js";
import { localDate } from "#lib/time.js";
import { makeSource, makeUser, prisma, resetDb, watch } from "./support/db.js";

beforeEach(async () => {
  await resetDb();
});

// 2026-11-29 05:00 PT (13:00Z), before the 06:00 run; and 10:30 PT the same day.
const EARLY = new Date("2026-11-29T13:00:00Z");
const LATER = new Date("2026-11-29T18:30:00Z");

async function failedCheck(source, at) {
  const run = await prisma.checkRun.create({ data: { trigger: "MANUAL", localDate: localDate(at), status: "DONE", matching: "done", sourcesTotal: 1, sourcesFailed: 1, createdAt: at, finishedAt: at } });
  await prisma.sourceCheck.create({ data: { runId: run.id, sourceId: source.id, outcome: "FAILED", errorCode: "server_error", complete: false, createdAt: at } });
}

describe("R3-4 transient flag wording around the morning run", () => {
  it("yesterday's failure before today's run: 'Couldn't check yesterday; will retry at 6:00 AM PT'", async () => {
    const u = await makeUser();
    const { source } = await makeSource({ status: "OK", consecutiveFailures: 1 });
    await watch(u, source);
    await failedCheck(source, new Date("2026-11-28T14:02:00Z"));
    const t = await getToday(u, { now: EARLY });
    expect(t.todayRun.state).toBe("scheduled");
    expect(t.flags).toHaveLength(1);
    expect(t.flags[0]).toMatchObject({ code: "server_error", severity: "muted", message: "Couldn't check yesterday; will retry at 6:00 AM PT" });
  });

  it("a failure from today keeps 'Couldn't check today; will retry.'", async () => {
    const u = await makeUser();
    const { source } = await makeSource({ status: "OK", consecutiveFailures: 1 });
    await watch(u, source);
    await failedCheck(source, new Date("2026-11-29T18:14:00Z"));
    const t = await getToday(u, { now: LATER });
    expect(t.flags[0]).toMatchObject({ code: "server_error", message: "Couldn't check today; will retry." });
  });
});
