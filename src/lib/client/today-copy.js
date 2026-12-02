/**
 * Today's header and empty-state sentences (R2-3, R2-4, R2-11), kept pure so
 * they are unit-tested. Only `allSourcesOk === true` unlocks the
 * "all checked" sentence; every other case names what is missing.
 */
import { formatCheckedAt } from "./format.js";

const HOUR = 3_600_000;
const plural = (n, one, many) => (n === 1 ? one : many);

/**
 * "Checked 10:14 AM PT" (+ "· oldest yesterday 6:02 AM PT" when the pages
 * were checked more than an hour apart), from the caller's own pages (R2-4).
 * @returns {string|null}
 */
export function checkedLine(lastChecked, now) {
  const newest = lastChecked?.newestAt;
  if (!newest) return null;
  const text = `Checked ${formatCheckedAt(newest, now)}`;
  const oldest = lastChecked.oldestAt;
  if (oldest && new Date(newest).getTime() - new Date(oldest).getTime() > HOUR) return `${text} · oldest ${formatCheckedAt(oldest, now)}`;
  return text;
}

/** " at 6:02 AM" / " yesterday at 6:02 AM" / " on Nov 27 at 6:02 AM" for the all-checked sentence. */
function sinceText(value, now) {
  const s = formatCheckedAt(value, now).replace(/ PT$/, "");
  if (!s) return "";
  if (s.startsWith("yesterday ")) return ` yesterday at ${s.slice("yesterday ".length)}`;
  const m = /^(.+), (\d{1,2}:\d{2} [AP]M)$/.exec(s);
  return m ? ` on ${m[1]} at ${m[2]}` : ` at ${s}`;
}

/**
 * The sentence shown when there are no strong new matches. Only `allSourcesOk`
 * unlocks "all checked"; every other case names what's missing. With possible
 * matches below it, it says "No new strong matches" so it never contradicts
 * the list (R3-4, PO-R2-1).
 * @param {object} data the /api/today body
 * @param {number|Date} now
 * @returns {string}
 */
export function emptyLine(data, now) {
  const summary = data?.sourceSummary || {};
  const total = Number(summary.total) || 0;
  const attention = Number(summary.attention) || 0;
  const checking = Number(summary.checking) || 0;
  const notChecked = Number(summary.notCheckedToday) || 0;
  // R2-28 as amended by R3-10 (orchestrator ruling 2026-12-01): a missed or stalled morning run gives no
  // all-clear UNLESS every active page has a complete OK check from today (allSourcesOk already requires
  // that, R2-3), in which case the all-clear is true no matter who ran the checks.
  const runState = data?.todayRun?.state;
  const runTrouble = runState === "missed" || runState === "stalled";
  const nothing = Number(data?.possibleCount) > 0 ? "No new strong matches" : "No new matching roles";
  if (data?.allSourcesOk === true && total > 0) {
    const since = data.lastChecked?.oldestAt ? sinceText(data.lastChecked.oldestAt, now) : "";
    const checked = total === 1 ? "Your 1 hiring page was checked" : `All ${total} hiring pages were checked`;
    return `${nothing} since yesterday. ${checked}${since}.`;
  }
  const parts = [];
  if (attention) parts.push(`${attention} ${plural(attention, "page needs", "pages need")} attention (above).`);
  if (checking) parts.push(`${checking} ${plural(checking, "page is", "pages are")} still being checked.`);
  if (notChecked) parts.push(`${notChecked} ${plural(notChecked, "page wasn't", "pages weren't")} checked today yet.`);
  if (!parts.length) {
    parts.push(
      runState === "missed"
        ? "This morning's check didn't run, so some results may be out of date."
        : runTrouble
          ? "This morning's check didn't finish, so some results may be out of date."
          : "Some pages haven't been checked today yet."
    );
  }
  return `${nothing} from the pages we could check. ${parts.join(" ")}`;
}

/**
 * Today's page summary: "2 of 3 hiring pages OK · 1 needs attention · …" (R3-4, PO-R2-3).
 * @param {{total?:number, ok?:number, attention?:number, checking?:number, notCheckedToday?:number}} summary
 * @returns {string|null} null when there are no active pages
 */
export function summaryLine(summary) {
  const total = Number(summary?.total) || 0;
  if (total <= 0) return null;
  const attention = Number(summary.attention) || 0;
  const checking = Number(summary.checking) || 0;
  const notChecked = Number(summary.notCheckedToday) || 0;
  // "1 of 1 hiring pages OK" stays as it is (asserted by QA's e2e/today.spec.mjs).
  const bits = [`${Number(summary.ok) || 0} of ${total} hiring pages OK`];
  if (attention) bits.push(`${attention} ${plural(attention, "needs", "need")} attention`);
  if (checking) bits.push(`${checking} being checked now`);
  if (notChecked) bits.push(`${notChecked} not checked today`);
  return bits.join(" · ");
}

/**
 * Onboarding's result line: "Found 3 roles, 3 match you." (R3-3, QA-R2-1). The role count is the
 * boards' open roles (`rolesFound`), not postings new to the database (`newPostings`, the
 * fallback for an older server). Matches are strong only (R2-8).
 * @param {{rolesFound?:number, newPostings?:number, myNewStrongMatches?:number, myNewMatches?:number}} run
 * @returns {string}
 */
export function foundLine(run) {
  const roles = Number(run?.rolesFound ?? run?.newPostings) || 0;
  const matches = Number(run?.myNewStrongMatches ?? run?.myNewMatches) || 0;
  return `Found ${roles} ${plural(roles, "role", "roles")}, ${matches} ${plural(matches, "matches", "match")} you.`;
}

/**
 * R3-10: the calm line shown instead of the "didn't run" warning when the morning run was missed but
 * every one of the caller's pages already has a complete OK check from today.
 * @param {object} data the /api/today body
 * @param {number|Date} now
 * @returns {string|null} null when the warning should stay
 */
export function missedButCheckedLine(data, now) {
  if (data?.todayRun?.state !== "missed" || data?.allSourcesOk !== true) return null;
  const since = data.lastChecked?.oldestAt ? sinceText(data.lastChecked.oldestAt, now) : "";
  return `The 6:00 AM check didn't run, but all your pages were checked today${since}.`;
}
