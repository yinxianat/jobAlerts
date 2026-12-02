/**
 * Tracker-tab row text (R2-10): when you applied, and the stale nudge.
 */
import { formatShortDate } from "./format.js";
import { jobStatusView } from "./status.js";

const TRACKER_TABS = new Set(["saved", "applied", "interviewing", "offer"]);
const DAY = 86_400_000;

/**
 * The tracker line for a row (R2-10): "Applied Nov 20" (back-dated dates are
 * honoured), or "{Status} {date}" from statusAt; "" outside the tracker tabs.
 * @param {any} match
 * @param {string|undefined} tab
 */
export function trackerLine(match, tab) {
  if (!TRACKER_TABS.has(tab)) return "";
  if (tab !== "saved" && match?.appliedAt) return `Applied ${formatShortDate(match.appliedAt)}`;
  if (match?.statusAt) return `${jobStatusView(match.status).label} ${formatShortDate(match.statusAt)}`;
  return "";
}

/**
 * "No update for 23 days" when the API marks the job stale (R2-10), or "".
 * @param {any} match
 * @param {number} now
 */
export function staleLine(match, now) {
  if (match?.stale !== true) return "";
  const t = new Date(match.statusAt).getTime();
  if (!Number.isFinite(t)) return "No recent update";
  const days = Math.max(1, Math.floor((now - t) / DAY));
  return `No update for ${days} ${days === 1 ? "day" : "days"}`;
}
