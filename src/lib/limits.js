/**
 * Input caps shared by server validation and client forms (pure, no imports), so a limit
 * is defined once and the UI's maxLength can never drift from the API's (AHA rule 16).
 * Pattern adapted from AhaReading src/lib/limits.js on 2026-11-27; values from plan §20.3.
 */

export const EMAIL_MAX = 254;
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;
/** Lowercase letters, digits, `_`, `.`, `-`. */
export const USERNAME_PATTERN = /^[a-z0-9_.-]{3,30}$/;
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;
export const DISPLAY_NAME_MAX = 80;
export const CODE_LENGTH = 6;
export const COMPANY_NAME_MAX = 120;
export const URL_MAX = 2048;
export const NOTE_MAX = 2000;
export const PROFILE_TITLES_MAX = 10;
export const PROFILE_TITLE_CHARS = 80;
export const SKILLS_MAX = 50;
export const SKILL_CHARS = 40;
export const STORY_MAX = 8000;
export const PRACTICE_ANSWER_MAX = 6000;
export const ASSISTANT_MESSAGE_MAX = 4000;
export const MOCK_TURN_MAX = 4000;
export const LABEL_MAX = 60;

/** Session lifetime in days (decision 5): User.sessionDays is clamped to this range. */
export const SESSION_DAYS_MIN = 1;
export const SESSION_DAYS_MAX = 365;
export const SESSION_DAYS_DEFAULT = 90;
/** "Stale" threshold for saved jobs (User.staleDays). */
export const STALE_DAYS_MIN = 1;
export const STALE_DAYS_MAX = 90;

/** client-error report caps (Brief v1 change 37). */
export const CLIENT_ERROR_MESSAGE_MAX = 500;
export const CLIENT_ERROR_STACK_MAX = 4000;

/** Abuse economics (Brief v1 change 33). */
export const MAX_WATCHED_COMPANIES = 150;
/** Hiring pages one user may watch for one company (R2-22, SEC-R1-7). */
export const MAX_SOURCES_PER_COMPANY = 10;
export const MAX_ACTIVE_USER_WORK = 10;
export const PROBES_PER_HOUR = 20;
export const PROBES_PER_DAY = 100;
