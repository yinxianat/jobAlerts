/**
 * Display vocabulary for enums the API returns (labels and chip tones).
 * Values mirror prisma/schema.prisma; an unknown value falls back to a
 * readable label so a new enum never renders blank.
 */

/** @param {string} value e.g. "NEEDS_ATTENTION" → "Needs attention" */
export function humanize(value) {
  if (typeof value !== "string" || !value) return "";
  const s = value.replace(/_/g, " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Job status chips (UX §4.1). */
export const JOB_STATUS = {
  NEW: { label: "New", tone: "accent" },
  SEEN: { label: "Seen", tone: "muted" },
  SAVED: { label: "Saved", tone: "neutral" },
  APPLIED: { label: "Applied", tone: "neutral" },
  INTERVIEWING: { label: "Interviewing", tone: "neutral" },
  OFFER: { label: "Offer", tone: "success" },
  REJECTED: { label: "Rejected", tone: "neutral" },
  DISMISSED: { label: "Dismissed", tone: "muted" },
};

/** The statuses a user can set from the status control, in order. */
export const SETTABLE_STATUSES = ["SAVED", "APPLIED", "INTERVIEWING", "OFFER", "REJECTED", "DISMISSED"];

/** Date-picker label per target status ("Applied on…"). */
export const STATUS_DATE_LABEL = {
  SAVED: "Saved on",
  APPLIED: "Applied on",
  INTERVIEWING: "Interview started on",
  OFFER: "Offer on",
  REJECTED: "Rejected on",
  DISMISSED: "Dismissed on",
  SEEN: "Seen on",
  NEW: "Found on",
};

/** Jobs tabs (Brief v1 change 41 / ENG-15). */
export const JOB_TABS = [
  { id: "new", label: "New" },
  { id: "saved", label: "Saved" },
  { id: "applied", label: "Applied" },
  { id: "interviewing", label: "Interviewing" },
  { id: "offer", label: "Offer" },
  { id: "archive", label: "Archive" },
];

/** Empty copy per tab (UX §8.1). */
export const JOB_TAB_EMPTY = {
  new: "Nothing new. You're up to date.",
  saved: "Save jobs you want to come back to.",
  applied: "Mark a job as Applied to track it here.",
  interviewing: "Jobs you move to Interviewing show here.",
  offer: "Offers you record show here.",
  archive: "Rejected and dismissed jobs, and closed postings you never acted on, show here.",
};

/** Source status chips (UX §4.1). */
export const SOURCE_STATUS = {
  OK: { label: "OK", tone: "success" },
  PENDING: { label: "Checking…", tone: "neutral", spinner: true },
  CHECKING: { label: "Checking…", tone: "neutral", spinner: true },
  BROKEN: { label: "Broken", tone: "warning" },
  OUTDATED: { label: "Outdated", tone: "warning" },
  PLATFORM_CHANGED: { label: "Moved", tone: "warning" },
  BLOCKED: { label: "Blocked", tone: "warning" },
  NEEDS_BROWSER: { label: "Needs browser", tone: "warning" },
  NEEDS_ATTENTION: { label: "Needs attention", tone: "warning" },
  PAUSED: { label: "Paused", tone: "muted" },
  INACTIVE: { label: "No longer checked", tone: "muted" },
  // R2-2 (PO-1): the status may still say OK/PENDING while the latest check failed or read only part.
  COULDNT_CHECK: { label: "Couldn't check", tone: "warning" },
  ADMIN_PAUSED: { label: "Paused by admin", tone: "muted" },
};

/**
 * The chip status for one hiring page, honest about its latest check
 * (R2-2): "Couldn't check" when the latest check isn't a complete OK, even if
 * the stored status still says OK or PENDING.
 * @param {{status?:string, latestOutcome?:string|null, latestComplete?:boolean|null, adminPausedAt?:string|null, adminPaused?:boolean}} source
 * @param {{paused?:boolean}} [options] paused for me
 */
export function sourceChipStatus(source, { paused = false } = {}) {
  if (paused) return "PAUSED";
  if (source?.adminPaused || source?.adminPausedAt) return "ADMIN_PAUSED";
  const st = source?.status;
  const latestBad = (source?.latestOutcome && source.latestOutcome !== "OK") || source?.latestComplete === false;
  if (latestBad && (st === "OK" || st === "PENDING" || !st)) return "COULDNT_CHECK";
  return st;
}

/** @param {string} status */
export function sourceStatusView(status) {
  return SOURCE_STATUS[status] || { label: humanize(status) || "Unknown", tone: "neutral" };
}

/** @param {string} status */
export function jobStatusView(status) {
  return JOB_STATUS[status] || { label: humanize(status) || "Unknown", tone: "neutral" };
}

export const SECTOR_LABEL = {
  GOVERNMENT_FEDERAL: "Government (federal)",
  GOVERNMENT_STATE_LOCAL: "Government (state)",
  EDUCATION_PUBLIC: "Public education",
  NONPROFIT: "Nonprofit",
  PRIVATE_PUBLIC_CO: "Public company",
  PRIVATE: "Private",
  UNKNOWN: "Sector unknown",
};

export const PENSION_LABEL = {
  DEFINED_BENEFIT: "Pension ✓",
  HYBRID: "Hybrid pension",
  NONE: "No pension",
  UNKNOWN: "Pension unknown",
};

export const WORKPLACE_LABEL = { ONSITE: "On-site", HYBRID: "Hybrid", REMOTE: "Remote", UNKNOWN: "" };

export const PLATFORM_LABEL = {
  GREENHOUSE: "Greenhouse",
  LEVER: "Lever",
  ASHBY: "Ashby",
  SMARTRECRUITERS: "SmartRecruiters",
  WORKABLE: "Workable",
  WORKDAY: "Workday",
  USAJOBS: "USAJOBS",
  NEOGOV: "NEOGOV",
  GENERIC_HTML: "Careers page",
};

/** Seniority options for profile and onboarding. */
export const SENIORITIES = [
  { value: "ENTRY", label: "Entry" },
  { value: "MID", label: "Mid" },
  { value: "SENIOR", label: "Senior" },
  { value: "STAFF", label: "Staff" },
  { value: "PRINCIPAL", label: "Principal" },
  { value: "MANAGER", label: "Manager" },
  { value: "DIRECTOR", label: "Director" },
];

/** Role families (plan §11.2), labels only; the server derives them. */
export const ROLE_FAMILIES = [
  ["software_engineering", "Software engineering"],
  ["frontend", "Frontend"],
  ["backend", "Backend"],
  ["fullstack", "Full stack"],
  ["mobile", "Mobile"],
  ["data_analytics", "Data analytics"],
  ["data_engineering", "Data engineering"],
  ["data_science", "Data science"],
  ["ml_ai_engineering", "ML / AI engineering"],
  ["devops_sre_platform", "DevOps, SRE, platform"],
  ["security", "Security"],
  ["qa_test", "QA and test"],
  ["engineering_management", "Engineering management"],
  ["product_management", "Product management"],
  ["solutions_architecture", "Solutions architecture"],
  ["other", "Other"],
].map(([value, label]) => ({ value, label }));

export const TITLE_SUGGESTIONS = [
  "Software Engineer",
  "Senior Software Engineer",
  "Staff Software Engineer",
  "Backend Engineer",
  "Data Engineer",
  "Data Analyst",
  "Site Reliability Engineer",
  "Engineering Manager",
];

/**
 * Flag actions offered in phase 1 (ENG-13). `admin` is the label an admin
 * sees for the same action when it differs (accept_drop).
 */
export const FLAG_ACTIONS = {
  retry: { label: "Retry now" },
  accept_drop: { label: "Hide these for me", admin: "Accept as real" },
  replace_url: { label: "Edit link" },
  pause_for_me: { label: "Pause for me" },
  remove_for_me: { label: "Remove for me" },
  dismiss_today: { label: "Dismiss for today" },
};

/** Phase-1 action ids in display order; anything else from the API is ignored. */
export const FLAG_ACTION_ORDER = ["retry", "accept_drop", "replace_url", "pause_for_me", "remove_for_me", "dismiss_today"];

/**
 * The actions to render for a flag: the API's list filtered to phase 1,
 * always ending with Dismiss for today (UX §4.2).
 * @param {unknown} actions
 * @returns {string[]}
 */
export function flagActions(actions) {
  const list = Array.isArray(actions) ? actions.map((a) => (typeof a === "string" ? a : a?.id || a?.type)).filter(Boolean) : [];
  const set = new Set(list.filter((a) => FLAG_ACTION_ORDER.includes(a)));
  if (set.size === 0) set.add("retry");
  set.add("dismiss_today");
  return FLAG_ACTION_ORDER.filter((a) => set.has(a));
}
