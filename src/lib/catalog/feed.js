/**
 * Daily Questions feed catalog (TEAM-BRIEF "DAILY QUESTIONS FEED BRIEF" DQ-7). Pure; importable by client and
 * server. Seeded by the orchestrator with keys; Builder-Feed completes labels, hints and library copy.
 * Behavioral themes and technical tags reuse src/lib/catalog/stories.js. Keys are stored on rows, so a key
 * may be added but never renamed or removed.
 */

/** Industries a user can pick (≤ 5). Keys are stable; labels are plain English. */
export const INDUSTRIES = Object.freeze([
  "software_saas", "fintech", "banking", "insurance", "healthcare", "biotech", "government", "education", "nonprofit",
  "ecommerce", "retail", "gaming", "media", "telecom", "automotive", "aerospace", "energy", "manufacturing",
  "logistics", "travel", "real_estate", "consulting", "legal", "security", "ai_ml",
]);

/** Plain-English label per industry key. */
export const INDUSTRY_LABEL = Object.freeze({
  software_saas: "Software and SaaS",
  fintech: "Fintech",
  banking: "Banking",
  insurance: "Insurance",
  healthcare: "Healthcare",
  biotech: "Biotech and life sciences",
  government: "Government",
  education: "Education",
  nonprofit: "Nonprofit",
  ecommerce: "E-commerce",
  retail: "Retail",
  gaming: "Gaming",
  media: "Media and entertainment",
  telecom: "Telecom",
  automotive: "Automotive",
  aerospace: "Aerospace and defense",
  energy: "Energy and utilities",
  manufacturing: "Manufacturing",
  logistics: "Logistics and supply chain",
  travel: "Travel and hospitality",
  real_estate: "Real estate",
  consulting: "Consulting",
  legal: "Legal",
  security: "Cybersecurity",
  ai_ml: "AI and machine learning",
});

/** Feedback reason chips (DQ-1). */
export const FEEDBACK_REASONS = Object.freeze(["too_easy", "too_hard", "wrong_tech", "wrong_level", "wrong_industry", "repeated", "great"]);

/** Chip label per feedback reason. */
export const FEEDBACK_REASON_LABEL = Object.freeze({
  too_easy: "Too easy",
  too_hard: "Too hard",
  wrong_tech: "Wrong tech",
  wrong_level: "Wrong level",
  wrong_industry: "Wrong industry",
  repeated: "Seen it before",
  great: "Great question",
});

/** The three relevance answers (mirrors the Prisma `FeedRelevance` enum), with their button copy. */
export const FEED_RELEVANCE = Object.freeze(["RELEVANT", "SOMEWHAT", "NOT_RELEVANT"]);
export const FEED_RELEVANCE_LABEL = Object.freeze({ RELEVANT: "Relevant", SOMEWHAT: "Somewhat", NOT_RELEVANT: "Not relevant" });
export const FEED_RELEVANCE_EMOJI = Object.freeze({ RELEVANT: "👍", SOMEWHAT: "🤏", NOT_RELEVANT: "👎" });

/** Question statuses (mirrors `FeedItemStatus`) and their history chip copy and tone. */
export const FEED_ITEM_STATUSES = Object.freeze(["NEW", "SAVED", "ANSWERED", "DISMISSED"]);
export const FEED_ITEM_STATUS_VIEW = Object.freeze({
  NEW: Object.freeze({ label: "New", tone: "info" }),
  SAVED: Object.freeze({ label: "Saved", tone: "neutral" }),
  ANSWERED: Object.freeze({ label: "Answered", tone: "success" }),
  DISMISSED: Object.freeze({ label: "Not for me", tone: "muted" }),
});

/** Levels a user can pick for the feed (the Seniority enum without UNKNOWN), with labels. */
export const FEED_LEVELS = Object.freeze(["INTERN", "ENTRY", "MID", "SENIOR", "STAFF", "PRINCIPAL", "MANAGER", "DIRECTOR", "EXECUTIVE"]);
export const FEED_LEVEL_LABEL = Object.freeze({
  INTERN: "Intern",
  ENTRY: "Entry level",
  MID: "Mid level",
  SENIOR: "Senior",
  STAFF: "Staff",
  PRINCIPAL: "Principal",
  MANAGER: "Manager",
  DIRECTOR: "Director",
  EXECUTIVE: "Executive",
});

/** Limits shared by client and server (DQ-1, DQ-5). */
export const FEED_LIMITS = Object.freeze({
  perDayMin: 1,
  perDayMax: 5,
  perDayDefault: 3,
  maxIndustries: 5,
  maxRoles: 5,
  roleMax: 80,
  maxTechStack: 15,
  techItemMax: 40,
  maxThemes: 27, // every Story Bank tag
  guidanceMax: 300,
  commentMax: 500,
  answerMax: 8000,
  generationsPerDay: 2, // the daily batch + one "Give me more"
  questionMax: 300,
  whyMax: 160,
  stepsMax: 5,
  stepMax: 120,
  exampleMax: 900,
  followUpsMax: 2,
  followUpMax: 200,
  tagsPerQuestion: 3,
  historyPage: 30,
  feedbackInPrompt: 20,
  recentQuestionsInPrompt: 60,
});

/** One tech-stack chip (DQ-6): letters, digits, space and . + # / - only, 1–40 characters. */
export const TECH_ITEM_PATTERN = /^[\p{L}\p{N} .+#/-]{1,40}$/u;
/** One target role: letters, digits, space and a little punctuation, 1–80 characters. */
export const ROLE_PATTERN = /^[\p{L}\p{N} .,+#/&()'-]{1,80}$/u;

/** Per-user rate limits (DQ-5). The DB still allows at most 2 generations per day. */
export const FEED_RATE_LIMITS = Object.freeze({
  generate: Object.freeze({ maxRequests: 10, windowMs: 60 * 60 * 1000 }), // generate + more together
  feedback: Object.freeze({ maxRequests: 60, windowMs: 10 * 60 * 1000 }),
  preferences: Object.freeze({ maxRequests: 30, windowMs: 10 * 60 * 1000 }),
  save: Object.freeze({ maxRequests: 60, windowMs: 10 * 60 * 1000 }), // save and dismiss
});

/**
 * Generic thinking steps for library questions (no AI), per question kind (DQ-1). ≤ 5 steps of ≤ 120 chars.
 * @type {Readonly<Record<"BEHAVIORAL"|"TECHNICAL", readonly string[]>>}
 */
export const LIBRARY_STEPS = Object.freeze({
  BEHAVIORAL: Object.freeze([
    "Pick one real moment, not a summary of many. Recent and specific beats impressive and vague.",
    "Set the scene in two sentences: where you were, what was at stake, and what your job was.",
    "Spend most of your answer on what you did. Say \"I\", and name the choices you made and why.",
    "End with the result. Use a number if you have one, and say what changed because of you.",
    "Add one sentence on what you learned or would do differently next time.",
  ]),
  TECHNICAL: Object.freeze([
    "Choose a piece of work you can explain in depth, and say the problem in one plain sentence.",
    "Describe the constraints: scale, deadlines, team, and the systems you had to work with.",
    "Walk through the options you considered and why you chose one. Name the trade-off.",
    "Explain how you checked it worked: tests, metrics, rollout, and anything that went wrong.",
    "Finish with the outcome and what you would change if you built it again.",
  ]),
});

/** "Why this question" for a library question, from its tag's hint. */
export const LIBRARY_WHY = "A common interview question. It asks about this: ";

/** Label shown on library questions (DQ-1). */
export const LIBRARY_LABEL = "Library question";
/** Label on every AI example answer (DQ-1, DQ-6). Never shown without it. */
export const AI_EXAMPLE_LABEL = "AI example, not your story";

/**
 * @param {unknown} key
 * @returns {boolean} true for a catalog industry key
 */
export function isIndustry(key) {
  return typeof key === "string" && INDUSTRIES.includes(key);
}

/**
 * @param {unknown} key
 * @returns {boolean} true for a catalog feedback reason
 */
export function isFeedbackReason(key) {
  return typeof key === "string" && FEEDBACK_REASONS.includes(key);
}

/**
 * @param {unknown} key
 * @returns {boolean} true for a level the feed accepts
 */
export function isFeedLevel(key) {
  return typeof key === "string" && FEED_LEVELS.includes(key);
}
