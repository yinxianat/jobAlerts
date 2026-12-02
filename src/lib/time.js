/**
 * Wall-clock helpers in the schedule's time zone (decision 11, Brief v1 change 44).
 * `Intl.DateTimeFormat` only, no date library, and never the process TZ: the same code
 * gives the same answer under TZ=UTC, TZ=Asia/Tokyo or a Pacific laptop.
 */

export const DEFAULT_TIMEZONE = "America/Los_Angeles";
export const DEFAULT_DAILY_RUN_LOCAL_TIME = "06:00";
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

const formatters = new Map();
function formatter(tz) {
  if (!formatters.has(tz)) {
    formatters.set(tz, new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }));
  }
  return formatters.get(tz);
}

function isValidZone(tz) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** @returns {string} SCHEDULE_TIMEZONE when it is a valid IANA zone, else America/Los_Angeles */
export function scheduleTimezone() {
  const configured = (process.env.SCHEDULE_TIMEZONE ?? "").trim();
  return configured && isValidZone(configured) ? configured : DEFAULT_TIMEZONE;
}

/** @returns {string} DAILY_RUN_LOCAL_TIME when it is a valid "HH:MM", else "06:00" */
export function dailyRunLocalTime() {
  const configured = (process.env.DAILY_RUN_LOCAL_TIME ?? "").trim();
  return HHMM.test(configured) ? configured : DEFAULT_DAILY_RUN_LOCAL_TIME;
}

function parts(date, tz) {
  const out = {};
  for (const p of formatter(tz).formatToParts(date)) out[p.type] = p.value;
  return out;
}

/**
 * Calendar date of an instant in a time zone.
 * @param {Date} [date] default now
 * @param {string} [tz] default scheduleTimezone()
 * @returns {string} "YYYY-MM-DD"
 */
export function localDate(date = new Date(), tz = scheduleTimezone()) {
  const p = parts(date, tz);
  return `${p.year}-${p.month}-${p.day}`;
}

/**
 * Local date and time now.
 * @param {string} [tz] default scheduleTimezone()
 * @param {Date} [now] test seam
 * @returns {{date:string, time:string, instant:Date}} time is "HH:MM" (24 h)
 */
export function localNow(tz = scheduleTimezone(), now = new Date()) {
  const p = parts(now, tz);
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, instant: now };
}

/**
 * Whether the local wall-clock time of `date` is at or after `hhmm` on its local day. On a
 * spring-forward day a time inside the skipped hour is reached at the first instant after it.
 * @param {Date} date
 * @param {string} hhmm "HH:MM"
 * @param {string} [tz] default scheduleTimezone()
 * @returns {boolean}
 */
export function isAtOrAfterLocalTime(date, hhmm, tz = scheduleTimezone()) {
  if (!HHMM.test(hhmm)) throw new Error("isAtOrAfterLocalTime expects HH:MM");
  const p = parts(date, tz);
  return `${p.hour}:${p.minute}` >= hhmm;
}

/** Pacific aliases from decision 11; they follow SCHEDULE_TIMEZONE. */
export const pacificNow = (now = new Date()) => localNow(scheduleTimezone(), now);
/** @param {Date} [date] @returns {string} "YYYY-MM-DD" in the schedule's zone */
export const pacificDate = (date = new Date()) => localDate(date, scheduleTimezone());

/**
 * Seconds until the next local midnight (used for budget `retryAfter`).
 * @param {Date} [now]
 * @param {string} [tz]
 * @returns {number} >= 1
 */
export function secondsUntilLocalMidnight(now = new Date(), tz = scheduleTimezone()) {
  return Math.max(1, Math.ceil((nextLocalMidnightSeconds(now, tz) * 1000 - now.getTime()) / 1000));
}

// Binary search over whole seconds (zone offsets are whole minutes) for the first second of the
// next local day; works across DST days of 23 or 25 hours.
function nextLocalMidnightSeconds(now, tz) {
  const today = localDate(now, tz);
  let lo = Math.floor(now.getTime() / 1000);
  let hi = lo + 26 * 3600;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (localDate(new Date(mid * 1000), tz) === today) lo = mid;
    else hi = mid;
  }
  return hi;
}

/**
 * The instant at which a local day starts (for "today's" DB queries).
 * @param {Date} [now]
 * @param {string} [tz]
 * @returns {Date}
 */
export function startOfLocalDay(now = new Date(), tz = scheduleTimezone()) {
  const today = localDate(now, tz);
  let lo = Math.floor(now.getTime() / 1000) - 26 * 3600;
  let hi = Math.floor(now.getTime() / 1000);
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (localDate(new Date(mid * 1000), tz) === today) hi = mid;
    else lo = mid;
  }
  return new Date(hi * 1000);
}
