// Unit tests for src/lib/client/format.js, validate.js and status.js.
import { describe, expect, it } from "vitest";
import { shortAge, formatSalary, formatCents, formatClock, formatPacificTime, daysUntilDate, dateInputToIso, safeHref, hostOf } from "../src/lib/client/format.js";
import { emailProblem, usernameProblem, passwordProblem, passwordStrength, urlProblem, normalizeUrlInput, cleanList } from "../src/lib/client/validate.js";
import { flagActions, jobStatusView, sourceStatusView, humanize, JOB_TABS } from "../src/lib/client/status.js";

const NOW = new Date("2026-11-27T18:00:00Z").getTime();

describe("format", () => {
  it("shortAge", () => {
    expect(shortAge("2026-11-27T10:00:00Z", NOW)).toBe("today");
    expect(shortAge("2026-11-25T10:00:00Z", NOW)).toBe("2d");
    expect(shortAge("2026-11-01T10:00:00Z", NOW)).toBe("3w");
    expect(shortAge(null, NOW)).toBe("");
  });
  it("salary only when published", () => {
    expect(formatSalary({ salaryMin: 150000, salaryMax: 190000 })).toBe("Salary: $150k–$190k (from the posting)");
    expect(formatSalary({ salaryMin: 150000 })).toBe("Salary: $150k (from the posting)");
    expect(formatSalary({ salaryMin: 45, salaryMax: 60, salaryPeriod: "HOUR" })).toBe("Salary: $45/hr–$60/hr (from the posting)");
    expect(formatSalary({})).toBe("");
  });
  it("cents, clock and Pacific time", () => {
    expect(formatCents(84)).toBe("$0.84");
    expect(formatCents(200)).toBe("$2.00");
    expect(formatClock("06:00")).toBe("6:00 AM");
    expect(formatClock("13:30")).toBe("1:30 PM");
    expect(formatPacificTime("2026-11-27T14:02:00Z")).toBe("6:02 AM PT");
  });
  it("daysUntilDate clamps to the server's 1..365 range", () => {
    const now = new Date(2026, 10, 27, 12, 0, 0).getTime();
    expect(daysUntilDate("2026-11-28", now)).toBe(2);
    expect(daysUntilDate("2027-11-27", now)).toBe(365);
    expect(daysUntilDate("2028-01-30", now)).toBeNull();
    expect(daysUntilDate("2026-11-01", now)).toBeNull();
    expect(daysUntilDate("nope", now)).toBeNull();
  });
  it("dateInputToIso keeps the chosen day", () => {
    const iso = dateInputToIso("2026-11-20");
    expect(new Date(iso).getDate()).toBe(20);
    expect(dateInputToIso("bad")).toBeNull();
  });
  it("safeHref allows only http(s)", () => {
    expect(safeHref("https://boards.greenhouse.io/acme/jobs/1")).toBe("https://boards.greenhouse.io/acme/jobs/1");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,x")).toBeNull();
    expect(safeHref(null)).toBeNull();
    expect(hostOf("https://jobs.lever.co/x")).toBe("jobs.lever.co");
  });
});

describe("validate", () => {
  it("email copy names the fix", () => {
    expect(emailProblem("nope")).toBe("Add an @ and a domain, like name@example.com.");
    expect(emailProblem("a@b.co")).toBeNull();
  });
  it("username and password rules", () => {
    expect(usernameProblem("ab")).toBeTruthy();
    expect(usernameProblem("yinxia.software")).toBeNull();
    expect(usernameProblem("bad name")).toBeTruthy();
    expect(passwordProblem("short")).toBe("At least 10 characters.");
    expect(passwordProblem("yinxia.software", { username: "yinxia.software" })).toBeTruthy();
    expect(passwordProblem("a-long-passphrase")).toBeNull();
    expect(passwordStrength("aaaaaaaaaaaa").label).toBe("Weak");
    expect(passwordStrength("Correct-Horse-9").label).toBe("Strong");
  });
  it("url checks and normalisation", () => {
    expect(urlProblem("")).toBeTruthy();
    expect(urlProblem("ftp://x.com")).toBe("That address can't be checked. Use a public https:// link.");
    expect(urlProblem("boards.greenhouse.io/acme")).toBeNull();
    expect(normalizeUrlInput("boards.greenhouse.io/acme")).toBe("https://boards.greenhouse.io/acme");
  });
  it("cleanList dedupes and caps", () => {
    expect(cleanList(["Java", "java", " SQL ", ""], { count: 10, length: 40 })).toEqual(["Java", "SQL"]);
    expect(cleanList(["a", "b", "c"], { count: 2, length: 40 })).toEqual(["a", "b"]);
  });
});

describe("status", () => {
  it("jobs tabs follow Brief v1 change 41", () => {
    expect(JOB_TABS.map((t) => t.id)).toEqual(["new", "saved", "applied", "interviewing", "offer", "archive"]);
  });
  it("labels and fallbacks", () => {
    expect(jobStatusView("OFFER")).toMatchObject({ label: "Offer", tone: "success" });
    expect(sourceStatusView("PLATFORM_CHANGED").label).toBe("Moved");
    expect(sourceStatusView("INACTIVE").label).toBe("No longer checked");
    expect(sourceStatusView("SOMETHING_NEW").label).toBe("Something new");
    expect(humanize("NEEDS_ATTENTION")).toBe("Needs attention");
  });
  it("flag actions: phase-1 only, Dismiss for today always last", () => {
    expect(flagActions(["retry", "find_fresh_link", "accept_drop"])).toEqual(["retry", "accept_drop", "dismiss_today"]);
    expect(flagActions([])).toEqual(["retry", "dismiss_today"]);
    expect(flagActions([{ id: "replace_url" }, "remove_for_me"])).toEqual(["replace_url", "remove_for_me", "dismiss_today"]);
  });
});
