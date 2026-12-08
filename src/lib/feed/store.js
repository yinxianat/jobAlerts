/**
 * Shared DB helpers for the Daily Questions feed (DQ-2, DQ-4): views, the generation mode decision, the
 * dedupe set and the batch insert. Every query filters by userId. Nothing here logs question, comment or
 * story text.
 */
import prisma from "../db.js";
import { checkBudget, userBudgetCents } from "../ai/budget.js";
import { modelFor } from "../ai/client.js";
import { worstCaseMicros } from "../ai/pricing.js";
import { localDate } from "../time.js";
import { FEED_LIMITS } from "../catalog/feed.js";
import { libraryQuestions } from "./library.js";

/** AiCall.feature for feed generations (DQ-2). */
export const FEED_AI_FEATURE = "feed.generate";
/** Work type (frozen catalog). */
export const FEED_WORK_TYPE = "feed.generate";
/** Output tokens for one generation (5 full questions fit in ~3,500). */
export const FEED_MAX_TOKENS = 8000;
/** Input tokens assumed for the budget pre-check (prompt with 60 recent questions and 20 feedback items). */
export const FEED_INPUT_TOKENS_ESTIMATE = 9000;

/**
 * Worst-case cost of one generation including the repair call, for the read-only budget pre-check.
 * @returns {number} micro-dollars
 */
export function feedWorstCaseMicros() {
  return 2 * worstCaseMicros(modelFor("strong"), { inputTokens: FEED_INPUT_TOKENS_ESTIMATE, maxTokens: FEED_MAX_TOKENS });
}

/**
 * Dedupe key of one batch (DQ-2): per user, day and batch, so two parallel clicks make one item.
 * @param {string} userId
 * @param {string} date "YYYY-MM-DD"
 * @param {number} batch
 * @returns {string}
 */
export function feedDedupeKey(userId, date, batch) {
  return `feed:${userId}:${date}:${batch}`;
}

/** @returns {string} today's date in the schedule zone (Pacific) */
export function feedToday() {
  return localDate();
}

/**
 * API shape of one question. The AI example is returned for display only (always labelled in the UI).
 * @param {object} q FeedQuestion row, optionally with `feedback`
 * @returns {object}
 */
export function questionView(q) {
  return {
    id: q.id,
    localDate: q.localDate,
    batch: q.batch,
    source: q.source,
    kind: q.kind,
    text: q.text,
    tags: q.tags,
    level: q.level,
    whyAsked: q.whyAsked,
    steps: Array.isArray(q.steps) ? q.steps : [],
    exampleAnswer: q.exampleAnswer,
    followUps: Array.isArray(q.followUps) ? q.followUps : [],
    status: q.status,
    storyId: q.storyId,
    feedback: q.feedback ? { relevance: q.feedback.relevance, reasons: q.feedback.reasons, comment: q.feedback.comment, updatedAt: q.feedback.updatedAt } : null,
    createdAt: q.createdAt,
  };
}

/**
 * Whether a batch for this user uses AI or the library, and why (DQ-2). Read-only.
 * @param {{id:string, role:string, aiDailyBudgetCents:number|null}} user
 * @param {object|null} prefs FeedPreference row
 * @param {object} [db]
 * @returns {Promise<{mode:"ai"|"library", reason:null|"no_preferences"|"paused"|"no_budget"|"budget_reached"}>}
 */
export async function generationMode(user, prefs, db = prisma) {
  if (!prefs) return { mode: "library", reason: "no_preferences" };
  if (prefs.paused) return { mode: "library", reason: "paused" };
  if (userBudgetCents(user) <= 0) return { mode: "library", reason: "no_budget" };
  const budget = await checkBudget(user.id, { costMicros: feedWorstCaseMicros(), db });
  if (!budget.allowed) return { mode: "library", reason: "budget_reached" };
  return { mode: "ai", reason: null };
}

/**
 * Every text hash the user has ever been shown (the dedupe set, DQ-2).
 * @param {string} userId
 * @param {object} [db]
 * @returns {Promise<Set<string>>}
 */
export async function seenHashes(userId, db = prisma) {
  const rows = await db.feedQuestion.findMany({ where: { userId }, select: { textHash: true } });
  return new Set(rows.map((r) => r.textHash));
}

/**
 * Insert one batch. `@@unique([userId, textHash])` makes a race-duplicate a skip, never an error.
 * @param {object} db transaction or client
 * @param {{userId:string, date:string, batch:number, questions:object[]}} input processed questions
 * @returns {Promise<number>} rows inserted
 */
export async function insertBatch(db, { userId, date, batch, questions }) {
  if (!questions.length) return 0;
  const res = await db.feedQuestion.createMany({
    data: questions.map((q) => ({
      userId, localDate: date, batch, source: q.source, kind: q.kind, text: q.text, textHash: q.textHash, tags: q.tags,
      level: q.level ?? null, whyAsked: q.whyAsked ?? null, steps: q.steps ?? [], exampleAnswer: q.exampleAnswer ?? null, followUps: q.followUps ?? [],
    })),
    skipDuplicates: true,
  });
  return res.count;
}

/**
 * Fill a batch from the library (no AI, no cost).
 * @param {object} db transaction
 * @param {{userId:string, date:string, batch:number, prefs:object|null, count?:number}} input
 * @returns {Promise<number>} rows inserted
 */
export async function insertLibraryBatch(db, { userId, date, batch, prefs, count }) {
  const n = count ?? prefs?.perDay ?? FEED_LIMITS.perDayDefault;
  const questions = libraryQuestions(prefs, { count: n, seenHashes: await seenHashes(userId, db), seed: `${userId}:${date}:${batch}` });
  return insertBatch(db, { userId, date, batch, questions });
}

/**
 * The active work item generating a batch for this day, if any.
 * @param {string} userId
 * @param {string} date
 * @param {object} [db]
 * @returns {Promise<{id:string, dedupeKey:string}|null>}
 */
export async function activeFeedItem(userId, date, db = prisma) {
  return db.workItem.findFirst({
    where: { type: FEED_WORK_TYPE, requestedById: userId, dedupeKey: { startsWith: `feed:${userId}:${date}:` }, status: { in: ["QUEUED", "RUNNING"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, dedupeKey: true },
  });
}
