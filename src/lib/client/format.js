/**
 * Dates, times and money for display. Timestamps are UTC on the wire and
 * converted only here (adapted from AhaReading src/lib/client/relative-time.js
 * on 2026-11-27). Pass `now` from state to keep renders pure.
 */

const UNITS = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

function toTime(value) {
  if (value == null || value === "") return NaN;
  return new Date(value).getTime();
}

/**
 * "2 days ago", "in 3 hours".
 * @param {string|number|Date|null|undefined} value
 * @param {number} [now]
 * @returns {string}
 */
export function relativeTime(value, now = Date.now()) {
  const t = toTime(value);
  if (!Number.isFinite(t)) return "";
  const seconds = Math.round((t - now) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return seconds <= 0 ? "just now" : "in a moment";
  const rtf = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
  for (const [unit, size] of UNITS) {
    if (abs >= size) return rtf.format(Math.round(seconds / size), unit);
  }
  return rtf.format(Math.round(seconds / 60), "minute");
}

/**
 * Short age for job rows: "today", "1d", "5d", "3w", "2mo".
 * @param {string|number|Date|null|undefined} value
 * @param {number} [now]
 */
export function shortAge(value, now = Date.now()) {
  const t = toTime(value);
  if (!Number.isFinite(t)) return "";
  const days = Math.floor((now - t) / 86400000);
  if (days <= 0) return "today";
  if (days < 14) return `${days}d`;
  if (days < 60) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 30)}mo`;
}

/**
 * @param {string|number|Date|null|undefined} value
 * @returns {string} "Nov 20, 2026"
 */
export function formatDate(value) {
  const t = toTime(value);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

/**
 * @param {string|number|Date|null|undefined} value
 * @returns {string} "Nov 20"
 */
export function formatShortDate(value) {
  const t = toTime(value);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/**
 * @param {string|number|Date|null|undefined} value
 * @returns {string} "Nov 20, 6:02 AM"
 */
export function formatDateTime(value) {
  const t = toTime(value);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/**
 * The check time in Pacific, as the product promises it ("6:02 AM PT").
 * @param {string|number|Date|null|undefined} value
 * @param {string} [timeZone]
 * @returns {string}
 */
export function formatPacificTime(value, timeZone = "America/Los_Angeles") {
  const t = toTime(value);
  if (!Number.isFinite(t)) return "";
  const s = new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  return `${s} PT`;
}

const PACIFIC = "America/Los_Angeles";

/** "YYYY-MM-DD" of an instant in a time zone. */
function dateKey(t, timeZone) {
  return new Date(t).toLocaleDateString("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone });
}

function previousDateKey(key) {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * A check time with its day, in Pacific (R2-11, PO-5), so yesterday's check
 * never reads as today's:
 *   today      → "6:02 AM PT"  (or "today 6:02 AM PT" with `todayWord`)
 *   yesterday  → "yesterday 6:02 AM PT"
 *   older      → "Nov 27, 6:02 AM PT"  (the year is added when it differs)
 * @param {string|number|Date|null|undefined} value
 * @param {number} [now]
 * @param {{todayWord?:boolean, timeZone?:string}} [options]
 * @returns {string} "" when the value is missing or invalid
 */
export function formatCheckedAt(value, now = Date.now(), { todayWord = false, timeZone = PACIFIC } = {}) {
  const t = toTime(value);
  if (!Number.isFinite(t)) return "";
  const time = formatPacificTime(t, timeZone);
  const day = dateKey(t, timeZone);
  const today = dateKey(now, timeZone);
  if (day === today) return todayWord ? `today ${time}` : time;
  if (day === previousDateKey(today)) return `yesterday ${time}`;
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  const date = new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone });
  return `${date}, ${time}`;
}

/**
 * "6:00 AM" from "06:00" (the API's scheduledFor).
 * @param {string} hhmm
 */
export function formatClock(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ""));
  if (!m) return "6:00 AM";
  const h = Number(m[1]);
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${suffix}`;
}

/**
 * "$150k" style for salaries.
 * @param {number} n
 */
function money(n) {
  if (!Number.isFinite(n)) return "";
  if (n >= 1000) return `$${Math.round(n / 1000)}k`;
  return `$${n}`;
}

/**
 * The salary line, only when the posting publishes one (UX §8.2).
 * @param {{salaryMin?:number|null, salaryMax?:number|null, salaryPeriod?:string|null}} posting
 * @returns {string} "" when unpublished
 */
export function formatSalary(posting) {
  const min = Number.isFinite(posting?.salaryMin) ? posting.salaryMin : null;
  const max = Number.isFinite(posting?.salaryMax) ? posting.salaryMax : null;
  if (min == null && max == null) return "";
  const hourly = /hour/i.test(posting?.salaryPeriod || "");
  const fmt = hourly ? (n) => `$${n}/hr` : money;
  const range = min != null && max != null && min !== max ? `${fmt(min)}–${fmt(max)}` : fmt(min ?? max);
  return `Salary: ${range} (from the posting)`;
}

/**
 * "$0.84" from cents.
 * @param {number} cents
 */
export function formatCents(cents) {
  const n = Number(cents);
  if (!Number.isFinite(n)) return "$0.00";
  return `$${(n / 100).toFixed(2)}`;
}

/**
 * `YYYY-MM-DD` for <input type="date"> in the viewer's zone.
 * @param {Date} [d]
 */
export function toDateInputValue(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Whole days from `now` until the end of the chosen local date, clamped to
 * 1..365 (the server's sessionDays range).
 * @param {string} dateValue YYYY-MM-DD
 * @param {number} [now]
 * @returns {number|null} null when the date is invalid or in the past
 */
export function daysUntilDate(dateValue, now = Date.now()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateValue || ""));
  if (!m) return null;
  const end = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59).getTime();
  if (!Number.isFinite(end) || end <= now) return null;
  const days = Math.ceil((end - now) / 86400000);
  // "One year from today" is 365 or 366 calendar days (+ the rest of today); the server caps at 365.
  if (days > 367) return null;
  return Math.min(365, Math.max(1, days));
}

/**
 * A local-noon ISO timestamp for a date picker value, so back-dated events
 * don't slip a day across time zones.
 * @param {string} dateValue YYYY-MM-DD
 * @returns {string|null}
 */
export function dateInputToIso(dateValue) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateValue || ""));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

/**
 * The host of a URL for display, or "" when it doesn't parse.
 * @param {string} url
 */
export function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/**
 * Only http(s) links are ever rendered as links (Brief v1 change 37).
 * @param {unknown} url
 * @returns {string|null}
 */
export function safeHref(url) {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}
