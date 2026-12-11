/**
 * Coach Q&A (owner request 2026-12-10). The coach asks follow-up questions about a story ("Ask me
 * more"); the user answers each one, may ask for a rephrase, and saves it. Saved answers are the user's
 * own words: the polish draft uses them and the fact checks accept them (polish.js userCorpus).
 *
 * Rules kept here:
 * - Every query is scoped by userId; another user's story or answer is a 404.
 * - A rephrase is never saved by the server. It comes back with `newClaims` (the deterministic extractor
 *   over the user's answer and story), so the UI can flag anything the user didn't say before they save.
 * - Limits: 30 answers per story, 6 pending questions, 60 rephrases and 30 "ask" calls per user per day
 *   (AiCall rows). Admins skip the daily limits (ADMIN LIMIT POLICY); the AI spend cap applies to everyone.
 * - No story or answer text in logs: runText stores only its own errors; story routes log fixed messages.
 */
import prisma from "../db.js";
import { FeatureError } from "../catalog/error-codes.js";
import { runText } from "../ai/client.js";
import { limitsApply } from "../auth/limit-policy.js";
import { startOfLocalDay, secondsUntilLocalMidnight } from "../time.js";
import { buildQuestionsPrompt, buildRephrasePrompt, storyQuestionsSchema, storyRephraseSchema } from "../ai/prompts/story-coach-qa.js";
import { extractNewClaims } from "./claims.js";
import { aiFailure, storyAiAvailable } from "./polish.js";
import { readSession } from "./polish-shared.js";
import { ANSWER_LIMITS, QA_AI_FEATURES, QA_DAILY_LIMITS, questionKey } from "./answers-shared.js";

const NO_STORY = "That story isn't in your Story Bank.";
const UNAVAILABLE = "AI help isn't available on your account today. An administrator can turn it on.";

/** @param {object} a @returns {object} API shape */
export function answerView(a) {
  return { id: a.id, question: a.question, answer: a.answer, originalAnswer: a.originalAnswer ?? null, createdAt: a.createdAt, updatedAt: a.updatedAt };
}

async function ownStory(userId, storyId) {
  const s = typeof storyId === "string" ? await prisma.story.findFirst({ where: { id: storyId, userId } }) : null;
  if (!s) throw new FeatureError(404, "not_found", NO_STORY);
  return s;
}

/** Pending questions stored on the story, minus any already answered. */
function pendingOf(story, answers) {
  const answered = new Set(answers.map((a) => questionKey(a.question)));
  const raw = Array.isArray(story.coachQuestions) ? story.coachQuestions : [];
  return raw.filter((q) => typeof q === "string" && q && !answered.has(questionKey(q))).slice(0, ANSWER_LIMITS.pending);
}

/**
 * The story's saved answers (oldest first).
 * @param {string} userId
 * @param {string} storyId
 * @returns {Promise<object[]>} rows
 */
export async function answersFor(userId, storyId) {
  return prisma.storyAnswer.findMany({ where: { userId, storyId }, orderBy: { createdAt: "asc" } });
}

/**
 * GET /api/stories/:id/answers → {answers, pending}.
 * @param {string} userId
 * @param {string} storyId
 */
export async function listAnswers(userId, storyId) {
  const story = await ownStory(userId, storyId);
  const answers = await answersFor(userId, story.id);
  return { answers: answers.map(answerView), pending: pendingOf(story, answers) };
}

/**
 * POST /api/stories/:id/answers. Saving answers a pending question, so it leaves the pending list.
 * @param {string} userId
 * @param {string} storyId
 * @param {{question:string, answer:string, originalAnswer:string|null}} input validated
 */
export async function createAnswer(userId, storyId, input) {
  return prisma.$transaction(async (tx) => {
    const story = await tx.story.findFirst({ where: { id: storyId, userId } });
    if (!story) throw new FeatureError(404, "not_found", NO_STORY);
    // Lock the story row so two saves can't both pass the cap.
    await tx.$queryRaw`SELECT id FROM "Story" WHERE id = ${story.id} FOR UPDATE`;
    const count = await tx.storyAnswer.count({ where: { storyId: story.id, userId } });
    if (count >= ANSWER_LIMITS.perStory) throw new FeatureError(409, "answer_limit");
    const row = await tx.storyAnswer.create({ data: { storyId: story.id, userId, ...input } });
    const answers = await tx.storyAnswer.findMany({ where: { storyId: story.id, userId }, orderBy: { createdAt: "asc" } });
    const pending = pendingOf(story, answers);
    await tx.story.updateMany({ where: { id: story.id, userId }, data: { coachQuestions: pending } });
    return { answer: answerView(row), pending };
  });
}

/**
 * PATCH /api/stories/:id/answers/:answerId {answer}.
 * @param {string} userId
 * @param {string} storyId
 * @param {string} answerId
 * @param {{answer:string}} input validated
 */
export async function updateAnswer(userId, storyId, answerId, input) {
  const res = typeof answerId === "string" ? await prisma.storyAnswer.updateMany({ where: { id: answerId, storyId, userId }, data: { answer: input.answer } }) : { count: 0 };
  if (res.count === 0) throw new FeatureError(404, "not_found", "That answer isn't saved any more.");
  return { answer: answerView(await prisma.storyAnswer.findFirst({ where: { id: answerId, userId } })) };
}

/**
 * DELETE /api/stories/:id/answers/:answerId.
 * @param {string} userId
 * @param {string} storyId
 * @param {string} answerId
 */
export async function deleteAnswer(userId, storyId, answerId) {
  const res = typeof answerId === "string" ? await prisma.storyAnswer.deleteMany({ where: { id: answerId, storyId, userId } }) : { count: 0 };
  if (res.count === 0) throw new FeatureError(404, "not_found", "That answer isn't saved any more.");
  return { ok: true };
}

async function enforceDaily(user, kind) {
  if (!storyAiAvailable(user)) throw new FeatureError(403, "ai_story_unavailable", UNAVAILABLE);
  if (!limitsApply(user)) return;
  const used = await prisma.aiCall.count({ where: { userId: user.id, feature: QA_AI_FEATURES[kind], createdAt: { gte: startOfLocalDay() }, outcome: { not: "budget_blocked" } } });
  if (used >= QA_DAILY_LIMITS[kind]) {
    throw new FeatureError(429, "coach_daily_limit", `You've used today's ${QA_DAILY_LIMITS[kind]} coach ${kind === "ask" ? "question requests" : "rephrases"}. You can continue tomorrow. Your answers are saved.`, { retryAfter: secondsUntilLocalMidnight() });
  }
}

/**
 * POST /api/stories/:id/questions → {pending}: up to 3 new follow-up questions, added to the pending list.
 * @param {{id:string, role:string}} user
 * @param {string} storyId
 * @param {{signal?:AbortSignal}} [options]
 */
export async function askQuestions(user, storyId, { signal } = {}) {
  const story = await ownStory(user.id, storyId);
  if (!String(story.originalText ?? "").trim()) throw new FeatureError(400, "invalid_input", "Write your story first.", { field: "originalText" });
  await enforceDaily(user, "ask");
  const answers = await answersFor(user.id, story.id);
  const pending = pendingOf(story, answers);
  const draftQuestions = readSession(story.polishSession)?.rounds.at(-1)?.draft?.questions ?? [];
  const alreadyAsked = [...pending, ...draftQuestions];
  let questions;
  try {
    const res = await runText({
      tier: "strong", feature: QA_AI_FEATURES.ask, userId: user.id, ...buildQuestionsPrompt({ story, answers, alreadyAsked }),
      maxTokens: 800, effort: "low", outputSchema: storyQuestionsSchema, deadlineAt: Date.now() + 45_000, signal,
    });
    questions = res.json.questions;
  } catch (err) {
    throw aiFailure(err);
  }
  const seen = new Set([...alreadyAsked, ...answers.map((a) => a.question)].map(questionKey));
  const fresh = questions.filter((q) => !seen.has(questionKey(q)));
  // Newest first; keep at most ANSWER_LIMITS.pending waiting.
  const next = [...fresh, ...pending].slice(0, ANSWER_LIMITS.pending);
  await prisma.story.updateMany({ where: { id: story.id, userId: user.id }, data: { coachQuestions: next } });
  return { pending: next, added: fresh.length };
}

/**
 * DELETE /api/stories/:id/questions {question} → {pending}: skip a pending question.
 * @param {string} userId
 * @param {string} storyId
 * @param {string} question
 */
export async function skipQuestion(userId, storyId, question) {
  const story = await ownStory(userId, storyId);
  const answers = await answersFor(userId, story.id);
  const key = questionKey(question);
  const next = pendingOf(story, answers).filter((q) => questionKey(q) !== key);
  await prisma.story.updateMany({ where: { id: story.id, userId }, data: { coachQuestions: next } });
  return { pending: next };
}

/**
 * POST /api/stories/:id/answers/rephrase {question, answer} → {text, why, newClaims}. Nothing is saved.
 * @param {{id:string, role:string}} user
 * @param {string} storyId
 * @param {{question:string, answer:string}} input validated
 * @param {{signal?:AbortSignal}} [options]
 */
export async function rephraseAnswer(user, storyId, { question, answer }, { signal } = {}) {
  const story = await ownStory(user.id, storyId);
  await enforceDaily(user, "rephrase");
  let out;
  try {
    const res = await runText({
      tier: "fast", feature: QA_AI_FEATURES.rephrase, userId: user.id, ...buildRephrasePrompt({ question, answer, story }),
      maxTokens: 1500, effort: "low", outputSchema: storyRephraseSchema, deadlineAt: Date.now() + 30_000, signal,
    });
    out = res.json;
  } catch (err) {
    throw aiFailure(err);
  }
  const corpus = [answer, story.originalText, story.situation, story.task, story.action, story.result, story.impact].filter(Boolean);
  const newClaims = extractNewClaims(out.text, corpus).map((c) => c.text);
  return { text: out.text, why: out.why, newClaims };
}
