// time.js under several process time zones, across both 2027 DST transitions (decision 11).
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { localDate, localNow, isAtOrAfterLocalTime, secondsUntilLocalMidnight, startOfLocalDay, scheduleTimezone, dailyRunLocalTime } from "#lib/time.js";

const LA = "America/Los_Angeles";
// 2027: DST starts Sun 14 Mar 02:00 PST → 03:00 PDT; ends Sun 7 Nov 02:00 PDT → 01:00 PST.
const CASES = [
  ["2027-03-14T13:59:00Z", "2027-03-14", "06:59", true],  // PDT (UTC-7) on spring-forward day
  ["2027-03-14T12:59:00Z", "2027-03-14", "05:59", false],
  ["2027-03-14T13:00:00Z", "2027-03-14", "06:00", true],
  ["2027-03-13T13:59:00Z", "2027-03-13", "05:59", false], // PST (UTC-8) the day before
  ["2027-03-13T14:00:00Z", "2027-03-13", "06:00", true],
  ["2027-11-07T13:59:00Z", "2027-11-07", "05:59", false], // PST after fall-back
  ["2027-11-07T14:00:00Z", "2027-11-07", "06:00", true],
  ["2027-11-06T13:00:00Z", "2027-11-06", "06:00", true],  // PDT the day before
  ["2027-11-07T06:30:00Z", "2027-11-06", "23:30", true], // late evening is still the previous day (PDT)
];

describe("time.js in America/Los_Angeles", () => {
  it.each(CASES)("%s → %s %s (06:00 reached: %s)", (iso, date, time, reached) => {
    const d = new Date(iso);
    expect(localDate(d, LA)).toBe(date);
    expect(localNow(LA, d)).toMatchObject({ date, time });
    expect(isAtOrAfterLocalTime(d, "06:00", LA)).toBe(reached);
  });

  it("day lengths across DST: 23 h in March, 25 h in November", () => {
    const march = startOfLocalDay(new Date("2027-03-14T20:00:00Z"), LA);
    expect(march.toISOString()).toBe("2027-03-14T08:00:00.000Z");
    expect(secondsUntilLocalMidnight(march, LA)).toBe(23 * 3600);
    const nov = startOfLocalDay(new Date("2027-11-07T20:00:00Z"), LA);
    expect(nov.toISOString()).toBe("2027-11-07T07:00:00.000Z");
    expect(secondsUntilLocalMidnight(nov, LA)).toBe(25 * 3600);
  });

  it("falls back to the defaults for invalid env values", () => {
    const saved = [process.env.SCHEDULE_TIMEZONE, process.env.DAILY_RUN_LOCAL_TIME];
    process.env.SCHEDULE_TIMEZONE = "Mars/Olympus";
    process.env.DAILY_RUN_LOCAL_TIME = "25:00";
    expect(scheduleTimezone()).toBe(LA);
    expect(dailyRunLocalTime()).toBe("06:00");
    [process.env.SCHEDULE_TIMEZONE, process.env.DAILY_RUN_LOCAL_TIME] = saved.map((v) => v ?? "");
  });
});

describe("the process time zone never changes the answer", () => {
  const script = `
    const t = await import("./src/lib/time.js");
    const cases = ${JSON.stringify(CASES)};
    const out = cases.map(([iso]) => { const d = new Date(iso); return [t.localDate(d, "${LA}"), t.localNow("${LA}", d).time, t.isAtOrAfterLocalTime(d, "06:00", "${LA}")]; });
    console.log(JSON.stringify(out));`;
  it.each(["UTC", "Asia/Tokyo", "America/Los_Angeles", "Pacific/Kiritimati"])("TZ=%s", (tz) => {
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, TZ: tz }, encoding: "utf8", cwd: process.cwd() });
    expect(run.stderr).toBe("");
    expect(JSON.parse(run.stdout)).toEqual(CASES.map(([, date, time, reached]) => [date, time, reached]));
  });
});
