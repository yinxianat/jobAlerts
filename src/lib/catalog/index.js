/**
 * Enums mirrored from prisma/schema.prisma (Brief v1 change 43), plus product catalogues
 * that several modules share. Pure, no imports: client code may import it too.
 * `tests/catalog.test.js` asserts every enum here equals the generated Prisma enum, so a
 * schema change that forgets this file fails the suite (Leeway rule 12).
 */

const e = (...values) => Object.freeze(values);

/** Prisma enums, in schema order. */
export const ENUMS = Object.freeze({
  Role: e("USER", "ADMIN"),
  UserStatus: e("ACTIVE", "DISABLED"),
  TokenPurpose: e("VERIFY_EMAIL", "INVITE", "RESET_PASSWORD"),
  Sector: e("GOVERNMENT_FEDERAL", "GOVERNMENT_STATE_LOCAL", "EDUCATION_PUBLIC", "NONPROFIT", "PRIVATE_PUBLIC_CO", "PRIVATE", "UNKNOWN"),
  PensionStatus: e("DEFINED_BENEFIT", "HYBRID", "NONE", "UNKNOWN"),
  ResearchStatus: e("NONE", "QUEUED", "RUNNING", "DONE", "PARTIAL", "FAILED"),
  Platform: e("GREENHOUSE", "LEVER", "ASHBY", "SMARTRECRUITERS", "WORKABLE", "WORKDAY", "USAJOBS", "NEOGOV", "GENERIC_HTML"),
  SourceStatus: e("PENDING", "OK", "BROKEN", "OUTDATED", "PLATFORM_CHANGED", "BLOCKED", "NEEDS_BROWSER", "NEEDS_ATTENTION", "INACTIVE"),
  RunTrigger: e("SCHEDULED", "MANUAL"),
  RunStatus: e("QUEUED", "RUNNING", "DONE", "PARTIAL", "FAILED"),
  RunSourceState: e("PENDING", "DONE"), // S-1 (phase 2): CheckRunSource.state
  StoryStatus: e("DRAFT", "READY"), // Story Bank v1 (SB-2)
  QuestionKind: e("BEHAVIORAL", "TECHNICAL"), // Story Bank v1; phase 4 adds practice kinds
  FeedItemStatus: e("NEW", "SAVED", "ANSWERED", "DISMISSED"), // Daily Questions (DQ-4)
  FeedRelevance: e("RELEVANT", "SOMEWHAT", "NOT_RELEVANT"),
  CheckOutcome: e("OK", "SUSPICIOUS", "FAILED", "SKIPPED"),
  Workplace: e("ONSITE", "HYBRID", "REMOTE", "UNKNOWN"),
  Seniority: e("INTERN", "ENTRY", "MID", "SENIOR", "STAFF", "PRINCIPAL", "MANAGER", "DIRECTOR", "EXECUTIVE", "UNKNOWN"),
  ClosedReason: e("COMPANY", "SOURCE_INACTIVE", "ADMIN_ACCEPTED_DROP"),
  MatchMethod: e("RULES", "AI"),
  JobStatus: e("NEW", "SEEN", "SAVED", "APPLIED", "INTERVIEWING", "OFFER", "REJECTED", "DISMISSED"),
  WorkStatus: e("QUEUED", "RUNNING", "DONE", "FAILED", "CANCELLED"),
});

/** Platforms with a phase-1 adapter. */
export const PHASE1_PLATFORMS = e("GREENHOUSE", "LEVER", "ASHBY", "SMARTRECRUITERS", "USAJOBS");

/** Display names for platforms. */
export const PLATFORM_LABELS = Object.freeze({
  GREENHOUSE: "Greenhouse",
  LEVER: "Lever",
  ASHBY: "Ashby",
  SMARTRECRUITERS: "SmartRecruiters",
  WORKABLE: "Workable",
  WORKDAY: "Workday",
  USAJOBS: "USAJOBS",
  NEOGOV: "NEOGOV",
  GENERIC_HTML: "Careers page",
});

/**
 * Jobs tabs (Brief v1 change 41, ENG-15). `new` = NEW or SEEN on an open posting;
 * `archive` = REJECTED, DISMISSED, or NEW/SEEN on a closed posting.
 */
export const JOB_TABS = e("new", "saved", "applied", "interviewing", "offer", "archive");

/**
 * Statuses a user may set through PATCH /api/jobs/:id. NEW and SEEN are allowed as an undo
 * (R2-9); every change writes an event and none is automatic.
 */
export const USER_SETTABLE_STATUSES = e("NEW", "SEEN", "SAVED", "APPLIED", "INTERVIEWING", "OFFER", "REJECTED", "DISMISSED");

/**
 * Score bands (plan §11.3, PO ruling a, R2-8): ≥ 60 is a strong match (Today's headline and
 * counts), 40–59 a possible match (shown marked, after strong ones), < 40 hidden.
 */
export const MATCH_STRONG_MIN = 60;
export const MATCH_POSSIBLE_MIN = 40;
/** Older names for the same thresholds. */
export const MATCH_SHOWN_MIN = MATCH_STRONG_MIN;
export const MATCH_BORDERLINE_MIN = MATCH_POSSIBLE_MIN;

/**
 * @param {number} score
 * @returns {"strong"|"possible"} the match's band
 */
export function matchBand(score) {
  return score >= MATCH_STRONG_MIN ? "strong" : "possible";
}

/** Tracker statuses that get the "No update for {n} days" nudge (R2-10). */
export const STALE_STATUSES = e("APPLIED", "INTERVIEWING", "OFFER");

/** Work item types this feature area handles (the queue catalog is Platform's). */
export const WORK_TYPES = Object.freeze({
  SOURCE_CHECK: "source.check",
  SOURCE_PROBE: "source.probe",
  MATCH_POSTING: "match.posting",
  MATCH_WATCH: "match.watch",
  MATCH_RESCORE: "match.rescore",
  MAINTENANCE_PURGE: "maintenance.purge",
  // Phase 2 (V1-7): research and AI matching
  COMPANY_SEARCH: "company.search",
  COMPANY_FACTS: "company.facts",
  SOURCE_RELINK: "source.relink",
  MATCH_AI: "match.ai",
  FEED_GENERATE: "feed.generate", // Daily Questions (DQ-2)
  MALL_AVATARS: "mall.avatars", // Skill Mall sample stories (2026-12-16)
  MALL_PREP: "mall.prep", // Skill Mall job prep (2026-12-18)
  MALL_TALK: "mall.talk", // Skill Mall daily talk (2026-12-21)
});

/** Work priorities (plan §19.1, ENG-2: match.watch is 2 because the user is waiting). */
export const PRIORITY = Object.freeze({
  PROBE: 1,
  CHECK_MANUAL: 2,
  MATCH_WATCH: 2,
  CHECK_SCHEDULED: 5,
  MATCH: 6,
  PURGE: 9,
  // Phase 2 (V1-7): a user waits on search and relink; facts run after an add; AI matching is background
  SEARCH: 1,
  RELINK: 1,
  FACTS: 3,
  MATCH_AI: 7,
  FEED: 2, // the user opened the feed and is waiting
});
