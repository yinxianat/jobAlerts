/**
 * English practice (owner request 2026-12-15, TEAM-BRIEF "ENGLISH PRACTICE BRIEF"): server side.
 *
 * Rules kept here:
 * - Every query is scoped by userId; another user's story or phrase is a 404.
 * - The story's own fields are never written: the English version lives in StoryPractice. The user copies
 *   sentences into the story themselves if they want to.
 * - Facts: the English version is checked with the claims extractor against the words the user gave and their
 *   story. Anything they didn't write comes back as `newClaims`, shown as "Check" warnings.
 * - Limits: 20 English versions and 60 "How do I say…?" per user per day (AiCall rows), 500 saved phrases
 *   (checked under a per-user lock). Admins skip these usage limits (ADMIN LIMIT POLICY); the AI spend cap
 *   applies to everyone.
 * - Progress carries the version's `generation`: a score earned on an older version is refused (409), so a
 *   Check in flight while the user remakes the version can't land on the new ladder.
 * - No story text in logs: runText stores only its own errors; story routes log fixed messages.
 */
import prisma from "../db.js";
import { Prisma } from "../../generated/prisma/client.ts";
import { FeatureError } from "../catalog/error-codes.js";
import { runText } from "../ai/client.js";
import { limitsApply } from "../auth/limit-policy.js";
import { startOfLocalDay, secondsUntilLocalMidnight } from "../time.js";
import { buildEnglishPrompt, buildSayPrompt, storyEnglishSchema, storySaySchema } from "../ai/prompts/english-practice.js";
import { extractNewClaims } from "../stories/claims.js";
import { aiFailure, assertStoryAi } from "../stories/polish.js";
import { calculateNextReview } from "./srs.js";
import { PRACTICE_AI_FEATURES, PRACTICE_DAILY_LIMITS, PRACTICE_LIMITS, phraseKey, phrasesInText, readProgress } from "./shared.js";

const NO_STORY = "That story isn't in your Story Bank.";
const NO_PHRASE = "That phrase isn't saved any more.";

async function ownStory(userId, storyId) {
  const s = typeof storyId === "string" ? await prisma.story.findFirst({ where: { id: storyId, userId } }) : null;
  if (!s) throw new FeatureError(404, "not_found", NO_STORY);
  return s;
}

/** @param {object|null} p a StoryPractice row @returns {object|null} API shape */
export function practiceView(p, savedKeys = []) {
  if (!p) return null;
  return {
    helpLang: p.helpLang,
    source: p.source,
    sentences: Array.isArray(p.sentences) ? p.sentences : [],
    phrases: Array.isArray(p.phrases) ? p.phrases : [],
    tips: Array.isArray(p.tips) ? p.tips : [],
    newClaims: p.newClaims ?? [],
    progress: readProgress(p.progress),
    generation: p.generation,
    savedKeys,
    updatedAt: p.updatedAt,
  };
}

/** The phrase keys of this version that the user already saved to My phrases. */
async function savedKeysFor(userId, phrases) {
  const keys = (Array.isArray(phrases) ? phrases : []).map((p) => phraseKey(p.en)).filter(Boolean);
  if (!keys.length) return [];
  const rows = await prisma.phraseCard.findMany({ where: { userId, enKey: { in: keys } }, select: { enKey: true } });
  return rows.map((r) => r.enKey);
}

/**
 * GET /api/stories/:id/practice → {story:{id,title,originalText,questionText}, practice|null}.
 * @param {string} userId
 * @param {string} storyId
 */
export async function getPractice(userId, storyId) {
  const story = await ownStory(userId, storyId);
  const practice = await prisma.storyPractice.findFirst({ where: { storyId: story.id, userId } });
  const savedKeys = practice ? await savedKeysFor(userId, practice.phrases) : [];
  return { story: { id: story.id, title: story.title, originalText: story.originalText, questionText: story.questionText ?? null }, practice: practiceView(practice, savedKeys) };
}

async function enforceDaily(user, kind) {
  assertStoryAi(user);
  if (!limitsApply(user)) return;
  const used = await prisma.aiCall.count({ where: { userId: user.id, feature: PRACTICE_AI_FEATURES[kind], createdAt: { gte: startOfLocalDay() }, outcome: { not: "budget_blocked" } } });
  if (used >= PRACTICE_DAILY_LIMITS[kind]) {
    throw new FeatureError(429, "practice_daily_limit", undefined, { retryAfter: secondsUntilLocalMidnight() });
  }
}

/**
 * POST /api/stories/:id/practice {source, helpLang} → {practice}: make (or remake) the English version.
 * Progress restarts, because the sentences changed.
 * @param {{id:string, role:string, aiDailyBudgetCents:number|null}} user
 * @param {string} storyId
 * @param {{source:string, helpLang:string}} input validated
 * @param {{signal?:AbortSignal}} [options]
 */
export async function makeEnglish(user, storyId, { source, helpLang }, { signal } = {}) {
  const story = await ownStory(user.id, storyId);
  await enforceDaily(user, "english");
  let out;
  try {
    const res = await runText({
      tier: "strong", feature: PRACTICE_AI_FEATURES.english, userId: user.id, ...buildEnglishPrompt({ source, helpLang, story }),
      maxTokens: 6000, effort: "low", outputSchema: storyEnglishSchema, deadlineAt: Date.now() + 60_000, signal,
    });
    out = res.json;
  } catch (err) {
    throw aiFailure(err);
  }
  const sentences = out.sentences.slice(0, PRACTICE_LIMITS.sentences);
  const phrases = phrasesInText(out.phrases, sentences).slice(0, PRACTICE_LIMITS.phrases);
  const corpus = [source, story.originalText, story.situation, story.task, story.action, story.result, story.impact, story.workplace, story.roleAtTime, ...(story.skills ?? [])].filter(Boolean);
  const newClaims = extractNewClaims(sentences.map((s) => s.en).join("\n"), corpus).map((c) => c.text);
  const data = { helpLang, source, sentences, phrases, newClaims, tips: out.tips ?? [], progress: {} };
  let row;
  try {
    row = await prisma.storyPractice.upsert({
      where: { storyId: story.id },
      create: { storyId: story.id, userId: user.id, ...data },
      update: { ...data, generation: { increment: 1 } },
    });
  } catch (err) {
    // The story was deleted while the AI was working: say so, not "something went wrong".
    if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === "P2003" || err.code === "P2025")) throw new FeatureError(404, "not_found", NO_STORY);
    throw err;
  }
  return { practice: practiceView(row, await savedKeysFor(user.id, phrases)) };
}

/**
 * PUT /api/stories/:id/practice/progress {step, score} → {progress}: keep the best score of each step.
 * @param {string} userId
 * @param {string} storyId
 * @param {{step:string, score:number}} input validated
 */
export async function saveProgress(userId, storyId, { step, score, generation }) {
  return prisma.$transaction(async (tx) => {
    const row = typeof storyId === "string" ? await tx.storyPractice.findFirst({ where: { storyId, userId } }) : null;
    if (!row) throw new FeatureError(404, "not_found", "Make your English version first.");
    await tx.$queryRaw`SELECT "storyId" FROM "StoryPractice" WHERE "storyId" = ${row.storyId} FOR UPDATE`;
    const fresh = await tx.storyPractice.findFirst({ where: { storyId: row.storyId, userId } });
    if (fresh.generation !== generation) throw new FeatureError(409, "practice_changed");
    const progress = readProgress(fresh.progress);
    progress[step] = { best: Math.max(progress[step].best, score), tries: progress[step].tries + 1 };
    await tx.storyPractice.update({ where: { storyId: row.storyId }, data: { progress } });
    return { progress };
  });
}

/**
 * DELETE /api/stories/:id/practice: remove the English version (the story itself is untouched).
 * @param {string} userId
 * @param {string} storyId
 */
export async function deletePractice(userId, storyId) {
  const res = typeof storyId === "string" ? await prisma.storyPractice.deleteMany({ where: { storyId, userId } }) : { count: 0 };
  if (res.count === 0) throw new FeatureError(404, "not_found", "There's no English version to remove.");
  return { ok: true };
}

/**
 * POST /api/stories/say {text, helpLang} → {options}. Nothing is saved.
 * @param {{id:string, role:string, aiDailyBudgetCents:number|null}} user
 * @param {{text:string, helpLang:string}} input validated
 * @param {{signal?:AbortSignal}} [options]
 */
export async function sayIt(user, { text, helpLang }, { signal } = {}) {
  await enforceDaily(user, "say");
  try {
    const res = await runText({
      tier: "fast", feature: PRACTICE_AI_FEATURES.say, userId: user.id, ...buildSayPrompt({ text, helpLang }),
      maxTokens: 800, effort: "low", outputSchema: storySaySchema, deadlineAt: Date.now() + 30_000, signal,
    });
    return { options: res.json.options };
  } catch (err) {
    throw aiFailure(err);
  }
}

// ── My phrases ──

/** @param {object} c a PhraseCard row @returns {object} API shape */
export function phraseView(c) {
  return { id: c.id, en: c.en, help: c.help, note: c.note ?? null, storyId: c.storyId ?? null, reviewCount: c.reviewCount, nextReviewAt: c.nextReviewAt, createdAt: c.createdAt };
}

/**
 * GET /api/stories/phrases → {phrases (newest first), due (due now, oldest due first, ≤ 50), total}.
 * @param {string} userId
 * @param {{now?:Date}} [options]
 */
export async function listPhrases(userId, { now = new Date() } = {}) {
  const [all, due, total] = await Promise.all([
    prisma.phraseCard.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: PRACTICE_LIMITS.phraseCards }),
    prisma.phraseCard.findMany({ where: { userId, nextReviewAt: { lte: now } }, orderBy: { nextReviewAt: "asc" }, take: 50 }),
    prisma.phraseCard.count({ where: { userId } }),
  ]);
  return { phrases: all.map(phraseView), due: due.map(phraseView), total };
}

/**
 * POST /api/stories/phrases → {phrase, created}. Saving the same English phrase again returns the saved one.
 * The cap is checked under a per-user lock (concurrent saves can't overshoot it); admins skip it.
 * @param {{id:string, role:string}} user
 * @param {{en:string, help:string, note:string|null, storyId:string|null}} input validated
 */
export async function savePhrase(user, { en, help, note, storyId }) {
  const userId = user.id;
  const enKey = phraseKey(en);
  if (!enKey) throw new FeatureError(400, "invalid_input", "Write the phrase in English.", { field: "en" });
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`phrases:${userId}`}))`;
    const existing = await tx.phraseCard.findFirst({ where: { userId, enKey } });
    if (existing) return { phrase: phraseView(existing), created: false };
    if (limitsApply(user)) {
      const count = await tx.phraseCard.count({ where: { userId } });
      if (count >= PRACTICE_LIMITS.phraseCards) throw new FeatureError(409, "phrase_limit");
    }
    const ownedStory = storyId ? await tx.story.findFirst({ where: { id: storyId, userId }, select: { id: true } }) : null;
    const row = await tx.phraseCard.create({ data: { userId, en, help, note, enKey, storyId: ownedStory?.id ?? null } });
    return { phrase: phraseView(row), created: true };
  });
}

/**
 * DELETE /api/stories/phrases/:id.
 * @param {string} userId
 * @param {string} id
 */
export async function deletePhrase(userId, id) {
  const res = typeof id === "string" ? await prisma.phraseCard.deleteMany({ where: { id, userId } }) : { count: 0 };
  if (res.count === 0) throw new FeatureError(404, "not_found", NO_PHRASE);
  return { ok: true };
}

/**
 * POST /api/stories/phrases/:id/review {quality} → {phrase}: SM-2 update.
 * @param {string} userId
 * @param {string} id
 * @param {{quality:number}} input validated
 * @param {{now?:Date}} [options]
 */
export async function reviewPhrase(userId, id, { quality }, { now = new Date() } = {}) {
  const card = typeof id === "string" ? await prisma.phraseCard.findFirst({ where: { id, userId } }) : null;
  if (!card) throw new FeatureError(404, "not_found", NO_PHRASE);
  const next = calculateNextReview(quality, card.intervalDays, card.easeFactor, card.repetitions, now);
  // Only if nobody reviewed it meanwhile (another tab): otherwise keep that review and return the card as it is.
  await prisma.phraseCard.updateMany({
    where: { id: card.id, userId, reviewCount: card.reviewCount },
    data: { intervalDays: next.interval, easeFactor: next.easeFactor, repetitions: next.repetitions, nextReviewAt: next.nextReviewAt, reviewCount: { increment: 1 } },
  });
  const after = await prisma.phraseCard.findFirst({ where: { id: card.id, userId } });
  if (!after) throw new FeatureError(404, "not_found", NO_PHRASE); // deleted meanwhile
  return { phrase: phraseView(after) };
}
