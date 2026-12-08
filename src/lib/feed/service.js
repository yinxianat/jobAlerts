/**
 * Daily Questions feed service (DQ-1..DQ-6). Every query filters by the caller's userId in the same query,
 * so another user's id is a 404 (TECHNICAL §8.4). GET paths never write. Generations are created only by an
 * explicit POST from the signed-in owner, under a per-user advisory lock, and `FeedDay` (one row per user
 * per Pacific day) enforces one daily batch plus one "more" for regular users. Admins may ask for more
 * batches (ADMIN LIMIT POLICY), each still budget-gated, behind the burst rail, and deduped.
 * Nothing here logs question, answer, comment or story text.
 */
import prisma from "../db.js";
import { FeatureError } from "../catalog/error-codes.js";
import { FEED_LIMITS } from "../catalog/feed.js";
import { enqueue } from "../jobs/queue.js";
import { limitsApply } from "../auth/limit-policy.js";
import { secondsUntilLocalMidnight } from "../time.js";
import { USER_WORK_TX } from "../timeouts.js";
import { userBudgetCents } from "../ai/budget.js";
import { createStory } from "../stories/service.js";
import { defaultPreferences, questionTitle } from "./validate.js";
import {
  FEED_WORK_TYPE, activeFeedItem, feedDedupeKey, feedToday, generationMode, insertLibraryBatch, questionView,
} from "./store.js";

const NOT_FOUND = "This question doesn't exist or was removed.";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const QUESTION_ORDER = [{ batch: "asc" }, { createdAt: "asc" }, { id: "asc" }];

function notFound() {
  return new FeatureError(404, "not_found", NOT_FOUND);
}

async function ownQuestion(userId, id, db = prisma) {
  const q = typeof id === "string" && id.length <= 64 ? await db.feedQuestion.findFirst({ where: { id, userId } }) : null;
  if (!q) throw notFound();
  return q;
}

function lockFeed(tx, userId) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`feed:${userId}`}))`;
}

/**
 * Parse the `?date=` of GET /api/feed: a "YYYY-MM-DD" not after today, default today.
 * @param {string|null} value
 * @returns {{ok:true, date:string}|{ok:false, message:string}}
 */
export function parseFeedDate(value) {
  const today = feedToday();
  if (value === null || value === undefined || value === "") return { ok: true, date: today };
  if (typeof value !== "string" || !DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) return { ok: false, message: "Use a date like 2026-12-08." };
  if (value > today) return { ok: false, message: "That day hasn't happened yet." };
  return { ok: true, date: value };
}

/**
 * Can this user ask for another batch today? Regular users: once ("Give me more"). Admins: while the
 * budget allows (ADMIN LIMIT POLICY). Read-only.
 * @param {object} user
 * @param {object|null} day FeedDay row for today
 * @param {object|null} prefs
 * @returns {Promise<boolean>}
 */
async function canGenerateMore(user, day, prefs) {
  if (!day || day.status === "generating") return false;
  if (limitsApply(user)) return !day.extraUsed;
  const mode = await generationMode(user, prefs);
  return mode.reason !== "no_budget" && mode.reason !== "budget_reached";
}

/**
 * GET /api/feed?date= (DQ-5). Read-only: a stale "generating" day (its work item is gone) is reported
 * as "failed" but not rewritten here.
 * @param {object} user caller
 * @param {string} date validated by parseFeedDate
 * @returns {Promise<{day:object, questions:object[], canGenerateMore:boolean, preferencesSaved:boolean, aiAvailable:boolean}>}
 */
export async function getFeed(user, date) {
  const [day, prefs, rows] = await Promise.all([
    prisma.feedDay.findUnique({ where: { userId_localDate: { userId: user.id, localDate: date } } }),
    prisma.feedPreference.findUnique({ where: { userId: user.id } }),
    prisma.feedQuestion.findMany({ where: { userId: user.id, localDate: date }, orderBy: QUESTION_ORDER, include: { feedback: true } }),
  ]);
  let status = day?.status ?? (prefs?.paused ? "paused" : "none");
  let workItemId;
  if (day?.status === "generating") {
    const item = await activeFeedItem(user.id, date);
    if (item) workItemId = item.id;
    else status = "failed";
  }
  const isToday = date === feedToday();
  return {
    day: { localDate: date, status, extraUsed: Boolean(day?.extraUsed), ...(workItemId ? { workItemId } : {}) },
    questions: rows.map(questionView),
    canGenerateMore: isToday ? await canGenerateMore(user, day ? { ...day, status } : null, prefs) : false,
    preferencesSaved: Boolean(prefs),
    aiAvailable: userBudgetCents(user) > 0,
  };
}

// A "generating" day whose work item is gone (crash, timeout): settle it as failed with library questions.
async function settleStale(tx, user, day, prefs) {
  const item = await activeFeedItem(user.id, day.localDate, tx);
  if (item) return { active: item };
  const count = await tx.feedQuestion.count({ where: { userId: user.id, localDate: day.localDate } });
  if (count === 0) await insertLibraryBatch(tx, { userId: user.id, date: day.localDate, batch: 0, prefs });
  await tx.feedDay.update({ where: { userId_localDate: { userId: user.id, localDate: day.localDate } }, data: { status: "failed" } });
  return { active: null };
}

async function startBatch(tx, user, { date, batch, prefs, dayExists, extra }) {
  const mode = await generationMode(user, prefs, tx);
  const data = mode.mode === "ai" ? { status: "generating" } : { status: "fallback" };
  if (extra) data.extraUsed = true;
  if (dayExists) await tx.feedDay.update({ where: { userId_localDate: { userId: user.id, localDate: date } }, data });
  else await tx.feedDay.create({ data: { userId: user.id, localDate: date, ...data } });
  if (mode.mode === "library") {
    await insertLibraryBatch(tx, { userId: user.id, date, batch, prefs });
    return { status: 200, libraryReason: mode.reason };
  }
  // Same transaction: the active-work cap or a dedupe hit rolls the FeedDay change back with it.
  const item = await enqueue(FEED_WORK_TYPE, { userId: user.id, localDate: date, batch }, { tx, requestedById: user.id, dedupeKey: feedDedupeKey(user.id, date, batch) });
  return { status: 202, workItemId: item.id };
}

/**
 * POST /api/feed/generate: start today's batch. 202 {workItemId} while AI works; 200 when today already
 * exists or the library filled it at once (no AI, no cost).
 * @param {object} user caller
 * @returns {Promise<{status:200|202, workItemId?:string, libraryReason?:string|null}>}
 */
export async function startGenerate(user) {
  const date = feedToday();
  return prisma.$transaction(async (tx) => {
    await lockFeed(tx, user.id);
    const [day, prefs] = await Promise.all([
      tx.feedDay.findUnique({ where: { userId_localDate: { userId: user.id, localDate: date } } }),
      tx.feedPreference.findUnique({ where: { userId: user.id } }),
    ]);
    if (day) {
      if (day.status === "generating") {
        const { active } = await settleStale(tx, user, day, prefs);
        if (active) return { status: 202, workItemId: active.id };
      }
      return { status: 200 };
    }
    return startBatch(tx, user, { date, batch: 0, prefs, dayExists: false, extra: false });
  }, USER_WORK_TX);
}

/**
 * POST /api/feed/more ("Give me more"). Regular users: once per day, then 429 feed_extra_used. Admins: any
 * number of batches, each a new batch number (ADMIN LIMIT POLICY). Two parallel clicks make one batch: the
 * second sees the first's active item and gets its id.
 * @param {object} user caller
 * @returns {Promise<{status:200|202, workItemId?:string, libraryReason?:string|null}>}
 * @throws {FeatureError} 429 feed_extra_used
 */
export async function startMore(user) {
  const date = feedToday();
  return prisma.$transaction(async (tx) => {
    await lockFeed(tx, user.id);
    let [day, prefs] = await Promise.all([
      tx.feedDay.findUnique({ where: { userId_localDate: { userId: user.id, localDate: date } } }),
      tx.feedPreference.findUnique({ where: { userId: user.id } }),
    ]);
    if (!day) return startBatch(tx, user, { date, batch: 0, prefs, dayExists: false, extra: false });
    if (day.status === "generating") {
      const { active } = await settleStale(tx, user, day, prefs);
      if (active) return { status: 202, workItemId: active.id };
    }
    if (limitsApply(user) && day.extraUsed) {
      throw new FeatureError(429, "feed_extra_used", undefined, { retryAfter: secondsUntilLocalMidnight() });
    }
    const last = await tx.feedQuestion.aggregate({ where: { userId: user.id, localDate: date }, _max: { batch: true } });
    const batch = (last._max.batch ?? 0) + 1;
    return startBatch(tx, user, { date, batch, prefs, dayExists: true, extra: true });
  }, USER_WORK_TX);
}

/**
 * GET /api/feed/history?cursor=: questions from days before today, newest day first.
 * @param {string} userId
 * @param {number} [cursor] offset
 * @returns {Promise<{questions:object[], nextCursor:string|null}>}
 */
export async function listHistory(userId, cursor = 0) {
  const offset = Number.isInteger(cursor) && cursor > 0 ? cursor : 0;
  const rows = await prisma.feedQuestion.findMany({
    where: { userId, localDate: { lt: feedToday() } },
    orderBy: [{ localDate: "desc" }, ...QUESTION_ORDER],
    skip: offset,
    take: FEED_LIMITS.historyPage + 1,
    include: { feedback: true },
  });
  const more = rows.length > FEED_LIMITS.historyPage;
  return { questions: rows.slice(0, FEED_LIMITS.historyPage).map(questionView), nextCursor: more ? String(offset + FEED_LIMITS.historyPage) : null };
}

/**
 * PATCH /api/feed/questions/:id {status:"DISMISSED"} ("Not for me"), or {status:"NEW"} to undo a dismissal.
 * A saved or answered question keeps its status.
 * @param {string} userId
 * @param {string} id
 * @param {"DISMISSED"|"NEW"} status
 * @returns {Promise<{question:object}>}
 * @throws {FeatureError} 404 for a missing question or another user's
 */
export async function setQuestionStatus(userId, id, status) {
  const q = await ownQuestion(userId, id);
  const from = status === "DISMISSED" ? "NEW" : "DISMISSED";
  await prisma.feedQuestion.updateMany({ where: { id: q.id, userId, status: from }, data: { status } });
  const row = await prisma.feedQuestion.findFirst({ where: { id: q.id, userId }, include: { feedback: true } });
  if (!row) throw notFound();
  return { question: questionView(row) };
}

/**
 * POST /api/feed/questions/:id/save {answer?} (DQ-3): a Story owned by the caller with the question, its
 * tags and kind, and **the user's answer only** (never the AI example). Idempotent: Builder-Stories'
 * `createStory` returns the existing story for the same `sourceQuestionId`.
 * @param {string} userId
 * @param {string} id
 * @param {string} answer "" when none
 * @returns {Promise<{story:object, created:boolean, question:object}>}
 * @throws {FeatureError} 404; 409 story_limit
 */
export async function saveQuestion(userId, id, answer) {
  const q = await ownQuestion(userId, id);
  const { story, created } = await createStory(userId, {
    title: questionTitle(q.text),
    originalText: answer, // the answer only; q.exampleAnswer is never read here (DQ-6 truthfulness)
    questionText: q.text,
    sourceQuestionId: q.id,
    tags: q.tags,
    questionKinds: [q.kind],
    promptKey: "feed",
  });
  const status = String(story.originalText ?? "").trim() ? "ANSWERED" : "SAVED";
  await prisma.feedQuestion.updateMany({ where: { id: q.id, userId }, data: { status, storyId: story.id } });
  const row = await prisma.feedQuestion.findFirst({ where: { id: q.id, userId }, include: { feedback: true } });
  return { story, created, question: questionView(row ?? { ...q, status, storyId: story.id }) };
}

/**
 * PUT /api/feed/questions/:id/feedback: one feedback per question, editable.
 * @param {string} userId
 * @param {string} id
 * @param {{relevance:string, reasons:string[], comment:string|null}} data validated
 * @returns {Promise<{feedback:object}>}
 * @throws {FeatureError} 404
 */
export async function putFeedback(userId, id, data) {
  const q = await ownQuestion(userId, id);
  const row = await prisma.feedFeedback.upsert({
    where: { questionId: q.id },
    create: { userId, questionId: q.id, ...data },
    update: data,
  });
  if (row.userId !== userId) throw notFound(); // unreachable: the question is the caller's
  return { feedback: { relevance: row.relevance, reasons: row.reasons, comment: row.comment, updatedAt: row.updatedAt } };
}

function prefsView(p) {
  return { kinds: p.kinds, themes: p.themes, techStack: p.techStack, level: p.level ?? null, industries: p.industries, roles: p.roles, perDay: p.perDay, guidance: p.guidance ?? null, paused: p.paused };
}

/**
 * GET /api/feed/preferences: saved preferences, or defaults pre-filled from the profile (not saved).
 * @param {string} userId
 * @returns {Promise<{preferences:object, saved:boolean}>}
 */
export async function getPreferences(userId) {
  const p = await prisma.feedPreference.findUnique({ where: { userId } });
  if (p) return { preferences: prefsView(p), saved: true };
  const profile = await prisma.profile.findUnique({ where: { userId }, select: { skills: true, seniorities: true, titles: true } });
  return { preferences: defaultPreferences(profile), saved: false };
}

/**
 * PUT /api/feed/preferences.
 * @param {string} userId
 * @param {object} data from validatePreferences
 * @returns {Promise<{preferences:object, saved:true}>}
 */
export async function putPreferences(userId, data) {
  const p = await prisma.feedPreference.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  return { preferences: prefsView(p), saved: true };
}
