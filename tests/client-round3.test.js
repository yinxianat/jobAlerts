// Round-3 copy (R3-3 onboarding role count, R3-4 Today copy): pure client helpers and the
// server's source-error copy.
import { describe, expect, it } from "vitest";
import { emptyLine, foundLine, summaryLine } from "../src/lib/client/today-copy.js";
import { sourceErrorMessage } from "../src/lib/sources/errors.js";
import { describeError } from "../src/lib/client/errors.js";

const NOW = new Date("2026-11-29T18:30:00Z").getTime();

describe("R3-3 onboarding 'Found {n} roles' (QA-R2-1)", () => {
  it("uses the board's role count (rolesFound), not newPostings, with plural agreement", () => {
    expect(foundLine({ rolesFound: 3, newPostings: 0, myNewStrongMatches: 3 })).toBe("Found 3 roles, 3 match you.");
    expect(foundLine({ rolesFound: 1, newPostings: 1, myNewStrongMatches: 1 })).toBe("Found 1 role, 1 matches you.");
    expect(foundLine({ rolesFound: 12, myNewStrongMatches: 0, myNewMatches: 4 })).toBe("Found 12 roles, 0 match you.");
    // An older server without rolesFound falls back to newPostings.
    expect(foundLine({ newPostings: 2, myNewMatches: 1 })).toBe("Found 2 roles, 1 matches you.");
  });
});

describe("R3-4 Today copy (PO-R2-1..4)", () => {
  const base = { sourceSummary: { total: 3, ok: 3, attention: 0, checking: 0, notCheckedToday: 0 }, lastChecked: { oldestAt: "2026-11-29T14:02:00Z" } };

  it("0 strong but some possible matches: 'No new strong matches', with the same all-clear rules (PO-R2-1)", () => {
    expect(emptyLine({ ...base, allSourcesOk: true, possibleCount: 2 }, NOW)).toBe("No new strong matches since yesterday. All 3 hiring pages were checked at 6:02 AM.");
    expect(emptyLine({ ...base, allSourcesOk: false, possibleCount: 2, sourceSummary: { total: 3, ok: 2, attention: 1 } }, NOW)).toBe(
      "No new strong matches from the pages we could check. 1 page needs attention (above)."
    );
    // R3-10 (amends R2-28): every page checked OK today makes the all-clear true even while a run is stalled.
    expect(emptyLine({ ...base, allSourcesOk: true, possibleCount: 2, todayRun: { state: "stalled" } }, NOW)).toMatch(/All 3 hiring pages were checked/);
    expect(emptyLine({ ...base, allSourcesOk: false, possibleCount: 2, sourceSummary: { total: 3, ok: 3 }, todayRun: { state: "stalled" } }, NOW)).not.toMatch(/were checked/);
    expect(emptyLine({ ...base, allSourcesOk: true, possibleCount: 0 }, NOW)).toMatch(/^No new matching roles since yesterday\./);
  });

  it("summary line agrees in number (PO-R2-3)", () => {
    expect(summaryLine({ total: 3, ok: 2, attention: 1 })).toBe("2 of 3 hiring pages OK · 1 needs attention");
    expect(summaryLine({ total: 3, ok: 1, attention: 2 })).toBe("1 of 3 hiring pages OK · 2 need attention");
    expect(summaryLine({ total: 1, ok: 1 })).toBe("1 of 1 hiring pages OK");
    expect(summaryLine({ total: 4, ok: 1, checking: 1, notCheckedToday: 2 })).toBe("1 of 4 hiring pages OK · 1 being checked now · 2 not checked today");
    expect(summaryLine({ total: 0 })).toBeNull();
  });

  it("not_configured reads as a plain sentence on the server and the client (PO-R2-2)", () => {
    const copy = "We can't check this hiring page right now. The administrator has been told.";
    expect(sourceErrorMessage("not_configured", {})).toBe(copy);
    expect(describeError({ code: "not_configured" }).message).toBe(copy);
  });
});

describe("R3-4 not_configured is critical, so 'The administrator has been told' is true", () => {
  it("alerts through the runner's CRITICAL log", async () => {
    const { SOURCE_ERRORS } = await import("../src/lib/sources/errors.js");
    expect(SOURCE_ERRORS.not_configured.critical).toBe(true);
  });
});
