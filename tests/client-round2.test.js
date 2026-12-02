// Unit tests for the round-2 client helpers: check-time dates (R2-11), Today copy (R2-3/R2-4),
// tracker rows (R2-10), honest source chips (R2-2), account switching (R2-14) and the
// check-run poll ceiling/stall (R2-5).
import { describe, expect, it, vi } from "vitest";
import { formatCheckedAt } from "../src/lib/client/format.js";
import { checkedLine, emptyLine } from "../src/lib/client/today-copy.js";
import { trackerLine, staleLine } from "../src/lib/client/tracker.js";
import { sourceChipStatus } from "../src/lib/client/status.js";
import { describeError, hasCopy } from "../src/lib/client/errors.js";
import { AUTH_CHANNEL, announceAuthChange, decideAccountCheck, recheckDue, rememberSwitch, takeSwitch, RECHECK_MIN_MS } from "../src/lib/client/account-switch.js";
import { poll, pollCheckRun, RUN_POLL_CEILING_MS } from "../src/lib/client/poll.js";

// 2026-11-29 10:30 AM PT (18:30Z).
const NOW = new Date("2026-11-29T18:30:00Z").getTime();

describe("formatCheckedAt (R2-11)", () => {
  it("today, yesterday, older, other year, invalid", () => {
    expect(formatCheckedAt("2026-11-29T14:02:00Z", NOW)).toBe("6:02 AM PT");
    expect(formatCheckedAt("2026-11-29T14:02:00Z", NOW, { todayWord: true })).toBe("today 6:02 AM PT");
    expect(formatCheckedAt("2026-11-28T14:02:00Z", NOW)).toBe("yesterday 6:02 AM PT");
    expect(formatCheckedAt("2026-11-27T14:02:00Z", NOW)).toBe("Nov 27, 6:02 AM PT");
    expect(formatCheckedAt("2025-12-30T14:02:00Z", NOW)).toBe("Dec 30, 2025, 6:02 AM PT");
    expect(formatCheckedAt(null, NOW)).toBe("");
    expect(formatCheckedAt("nope", NOW)).toBe("");
  });
  it("uses the Pacific date, not UTC: 11:30 PM PT yesterday is 'yesterday' even though it is today in UTC", () => {
    expect(formatCheckedAt("2026-11-29T07:30:00Z", NOW)).toBe("yesterday 11:30 PM PT");
  });
});

describe("Today copy (R2-3, R2-4)", () => {
  it("header: newest check, plus the oldest when more than 1 h apart", () => {
    expect(checkedLine(null, NOW)).toBeNull();
    expect(checkedLine({ newestAt: "2026-11-29T18:14:00Z", oldestAt: "2026-11-29T17:30:00Z" }, NOW)).toBe("Checked 10:14 AM PT");
    expect(checkedLine({ newestAt: "2026-11-29T18:14:00Z", oldestAt: "2026-11-28T14:02:00Z" }, NOW)).toBe("Checked 10:14 AM PT · oldest yesterday 6:02 AM PT");
  });
  it("a scheduled 06:02 run then a manual 10:14 check → 'Checked 10:14 AM PT'", () => {
    expect(checkedLine({ newestAt: "2026-11-29T18:14:00Z", oldestAt: "2026-11-29T18:14:00Z" }, NOW)).toMatch(/^Checked 10:14 AM PT$/);
  });
  it("'all checked' only when allSourcesOk is true", () => {
    const base = { sourceSummary: { total: 3, ok: 3, attention: 0, checking: 0, notCheckedToday: 0 }, lastChecked: { oldestAt: "2026-11-29T14:02:00Z" } };
    expect(emptyLine({ ...base, allSourcesOk: true }, NOW)).toBe("No new matching roles since yesterday. All 3 hiring pages were checked at 6:02 AM.");
    // Missing allSourcesOk (old server) never claims everything was checked.
    expect(emptyLine(base, NOW)).toMatch(/^No new matching roles from the pages we could check\./);
    expect(emptyLine({ ...base, allSourcesOk: false, sourceSummary: { total: 3, ok: 2, attention: 1 } }, NOW)).toBe(
      "No new matching roles from the pages we could check. 1 page needs attention (above)."
    );
    expect(emptyLine({ ...base, allSourcesOk: false, sourceSummary: { total: 3, ok: 1, notCheckedToday: 2 } }, NOW)).toBe(
      "No new matching roles from the pages we could check. 2 pages weren't checked today yet."
    );
    expect(emptyLine({ ...base, allSourcesOk: true, lastChecked: { oldestAt: "2026-11-28T14:02:00Z" } }, NOW)).toBe(
      "No new matching roles since yesterday. All 3 hiring pages were checked yesterday at 6:02 AM."
    );
    expect(emptyLine({ allSourcesOk: true, sourceSummary: { total: 0 } }, NOW)).toMatch(/pages we could check/);
  });
});

describe("tracker rows (R2-10)", () => {
  it("Applied {date} in applied/interviewing/offer; status date in saved; nothing in new/archive", () => {
    const m = { status: "INTERVIEWING", statusAt: "2026-11-25T20:00:00Z", appliedAt: "2026-11-20T20:00:00Z" };
    expect(trackerLine(m, "interviewing")).toBe("Applied Nov 20");
    expect(trackerLine({ ...m, appliedAt: null }, "interviewing")).toBe("Interviewing Nov 25");
    expect(trackerLine({ status: "SAVED", statusAt: "2026-11-25T20:00:00Z" }, "saved")).toBe("Saved Nov 25");
    expect(trackerLine(m, "new")).toBe("");
    expect(trackerLine(m, "archive")).toBe("");
  });
  it("stale nudge only when the API says stale", () => {
    expect(staleLine({ stale: true, statusAt: "2026-11-06T18:30:00Z" }, NOW)).toBe("No update for 23 days");
    expect(staleLine({ stale: false, statusAt: "2026-11-06T18:30:00Z" }, NOW)).toBe("");
    expect(staleLine({}, NOW)).toBe("");
  });
});

describe("source chips (R2-2)", () => {
  it("an OK/PENDING source whose latest check failed or was incomplete says Couldn't check", () => {
    expect(sourceChipStatus({ status: "OK", latestOutcome: "OK", latestComplete: true })).toBe("OK");
    expect(sourceChipStatus({ status: "OK", latestOutcome: "FAILED" })).toBe("COULDNT_CHECK");
    expect(sourceChipStatus({ status: "PENDING", latestOutcome: "FAILED" })).toBe("COULDNT_CHECK");
    expect(sourceChipStatus({ status: "OK", latestOutcome: "OK", latestComplete: false })).toBe("COULDNT_CHECK");
    expect(sourceChipStatus({ status: "BROKEN", latestOutcome: "FAILED" })).toBe("BROKEN");
    expect(sourceChipStatus({ status: "OK" }, { paused: true })).toBe("PAUSED");
    expect(sourceChipStatus({ status: "OK", adminPausedAt: "2026-11-29T00:00:00Z" })).toBe("ADMIN_PAUSED");
  });
});

describe("round-2 copy", () => {
  it("incomplete_check, poll ceiling and the delete-account password have copy", () => {
    expect(hasCopy("incomplete_check")).toBe(true);
    expect(describeError({ code: "incomplete_check" }).message).toBe("We could only read part of this page today.");
    expect(describeError({ code: "poll_ceiling" }).actionLabel).toBe("Check now");
    expect(describeError({ code: "invalid_credentials", field: "password" }, "delete_account").message).toBe("That password isn't right.");
  });
  it("probe errors carry the 'See open jobs' tip (R2-15)", () => {
    expect(describeError({ code: "not_a_job_board" }, "probe").message).toMatch(/See open jobs/);
    expect(describeError({ code: "needs_browser" }, "probe").message).toMatch(/See open jobs/);
  });
});

describe("account switching (R2-14)", () => {
  it("decides from the re-read /api/auth/me", () => {
    expect(decideAccountCheck("u1", { user: { id: "u1" } })).toBe("same");
    expect(decideAccountCheck("u1", { user: { id: "u2" } })).toBe("switched");
    expect(decideAccountCheck("u1", null, { code: "unauthenticated", status: 401 })).toBe("signed_out");
    expect(decideAccountCheck("u1", null, { code: "offline" })).toBe("unknown");
    expect(decideAccountCheck("u1", null, { code: "server_error", status: 500 })).toBe("unknown");
    expect(decideAccountCheck(null, { user: { id: "u2" } })).toBe("unknown");
  });
  it("throttles focus checks to once per 30 s", () => {
    expect(recheckDue(0, 1000)).toBe(true);
    expect(recheckDue(1000, 1000 + RECHECK_MIN_MS - 1)).toBe(false);
    expect(recheckDue(1000, 1000 + RECHECK_MIN_MS)).toBe(true);
  });
  it("broadcasts on cp-auth and never throws", () => {
    const sent = [];
    class FakeChannel {
      constructor(name) {
        this.name = name;
      }
      postMessage(m) {
        sent.push([this.name, m]);
      }
      close() {}
    }
    announceAuthChange("login", { userId: "u9" }, FakeChannel);
    expect(sent[0][0]).toBe(AUTH_CHANNEL);
    expect(sent[0][1]).toMatchObject({ kind: "login", userId: "u9" });
    expect(() => announceAuthChange("logout", {}, undefined)).not.toThrow();
    class Broken {
      constructor() {
        throw new Error("blocked");
      }
    }
    expect(() => announceAuthChange("logout", {}, Broken)).not.toThrow();
  });
  it("remembers the switched-to username across the reload, once", () => {
    const m = new Map();
    const storage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
    rememberSwitch("yinxia.data", storage);
    expect(takeSwitch(storage)).toBe("yinxia.data");
    expect(takeSwitch(storage)).toBeNull();
  });
});

describe("check-run polling never spins forever (R2-5)", () => {
  it("stops with poll_stalled when the server marks the run stalled", async () => {
    const fetcher = vi.fn(async () => ({ status: "RUNNING", stalled: true, sourcesDone: 0, sourcesTotal: 2 }));
    await expect(pollCheckRun("r1", { fetcher, sleepFn: async () => {} })).rejects.toMatchObject({ code: "poll_stalled" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("stops with poll_ceiling after 10 minutes", async () => {
    expect(RUN_POLL_CEILING_MS).toBe(600_000);
    let t = 0;
    const clock = () => t;
    const sleepFn = async (ms) => {
      t += ms;
    };
    const fetcher = vi.fn(async () => ({ status: "RUNNING", sourcesDone: 0, sourcesTotal: 1 }));
    await expect(pollCheckRun("r1", { fetcher, sleepFn, clock })).rejects.toMatchObject({ code: "poll_ceiling" });
    expect(fetcher).toHaveBeenCalledTimes(300);
  });
  it("a finished run still resolves normally; no ceiling by default for generic poll", async () => {
    const seq = [{ status: "RUNNING" }, { status: "DONE", matching: "done" }];
    expect(await pollCheckRun("r1", { fetcher: async () => seq.shift(), sleepFn: async () => {} })).toMatchObject({ status: "DONE" });
    const seq2 = [{ v: 1 }, { v: 2 }];
    expect(await poll(async () => seq2.shift(), { isDone: (v) => v.v === 2, sleepFn: async () => {} })).toEqual({ v: 2 });
  });
});

// R2-28 as amended by R3-10 (orchestrator ruling): a missed/stalled run blocks the all-clear only when the
// caller's pages are NOT all checked OK today; the wording says "didn't run" (missed) or "didn't finish" (stalled).
import { emptyLine as emptyLineR228, missedButCheckedLine } from "#lib/client/today-copy.js";
import { describe as describeR228, expect as expectR228, it as itR228 } from "vitest";
describeR228("R2-28 / R3-10 emptyLine", () => {
  const ok = { allSourcesOk: true, sourceSummary: { total: 3 }, lastChecked: { oldestAt: new Date().toISOString() } };
  const notOk = { allSourcesOk: false, sourceSummary: { total: 3 } };
  itR228("all-clear when every page was checked OK today, even if the morning run was missed", () => {
    const d = { ...ok, todayRun: { state: "missed" } };
    expectR228(emptyLineR228(d, new Date())).toMatch(/^No new matching roles since yesterday\. All 3 hiring pages were checked/);
    expectR228(missedButCheckedLine(d, new Date())).toMatch(/^The 6:00 AM check didn't run, but all your pages were checked today/);
  });
  itR228("missed and not all checked: no all-clear, says didn't run", () => {
    const line = emptyLineR228({ ...notOk, todayRun: { state: "missed" } }, new Date());
    expectR228(line).not.toMatch(/were checked/);
    expectR228(line).toMatch(/didn't run/);
    expectR228(missedButCheckedLine({ ...notOk, todayRun: { state: "missed" } }, new Date())).toBeNull();
  });
  itR228("stalled and not all checked: says didn't finish", () => {
    expectR228(emptyLineR228({ ...notOk, todayRun: { state: "stalled" } }, new Date())).toMatch(/didn't finish/);
  });
  itR228("one page reads 'Your 1 hiring page was checked'", () => {
    expectR228(emptyLineR228({ ...ok, sourceSummary: { total: 1 }, todayRun: { state: "done" } }, new Date())).toMatch(/Your 1 hiring page was checked/);
  });
});
