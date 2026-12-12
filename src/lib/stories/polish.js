/**
 * Story Bank v2: the AI story coach (TEAM-BRIEF SB2-2..SB2-4). Synchronous by orchestrator decision:
 * one strong-tier `runText` draft plus one fast-tier independent judge inside POLISH_BUDGET_MS (60 s),
 * no work item. A story goes to the AI only when the user presses a polish action.
 *
 * Rules kept here:
 * - `originalText` is never written by anything in this module.
 * - Every draft gets the truthfulness check: the deterministic extractor (claims.js) over the
 *   user-supplied corpus (story text, saved STAR, workplace, role, skills, every feedback text of the
 *   session), plus the judge. A judge failure, refusal, timeout or budget block gives the rules-only
 *   result with `judgeUnavailable: true`, never a silent pass.
 * - Saving needs every claim of the round kept or removed (409 `polish_unresolved`).
 * - 6 rounds per session, 20 polish rounds per user per day (AiCall rows), budget $0 → `ai_story_unavailable`.
 *   Admins skip the round and daily limits (ADMIN LIMIT POLICY); everything else applies to them.
 * - No story text in logs or AiCall.detail: runText stores only its own error messages, and story
 *   routes log fixed messages (route.js).
 */
import prisma from "../db.js";
import { Prisma } from "../../generated/prisma/client.ts";
import { FeatureError } from "../catalog/error-codes.js";
import { runText, aiBackend } from "../ai/client.js";
import { AiError } from "../ai/errors.js";
import { userBudgetCents } from "../ai/budget.js";
import { limitsApply } from "../auth/limit-policy.js";
import { startOfLocalDay, secondsUntilLocalMidnight } from "../time.js";
import polishSchema from "../ai/schemas/story-polish.js";
import { buildPolishPrompt } from "../ai/prompts/story-polish.js";
import { buildJudgePrompt, storyJudgeSchema } from "../ai/prompts/story-judge.js";
import { extractNewClaims, mergeClaims, removeClaimFrom } from "./claims.js";
import {
  BLANK, DRAFT_FIELDS, JUDGE_MAX_MS, readSession, roundIndex, sessionView, SESSION_ROUNDS_STORED, JUDGE_MIN_MS, POLISH_BUDGET_MS, POLISH_CAPS, POLISH_DAILY_LIMIT, POLISH_DRAFT_MS, POLISH_MAX_ROUNDS, STORY_AI_FEATURES,
} from "./polish-shared.js";
import { STORY_LIMITS } from "./validate.js";
import { storyView } from "./service.js";

const NO_STORY = "This story doesn't exist or was deleted.";
const UNAVAILABLE = "AI help isn't available on your account today. An administrator can turn it on.";

async function ownStory(userId, id, db = prisma) {
  const s = typeof id === "string" ? await db.story.findFirst({ where: { id, userId } }) : null;
  if (!s) throw new FeatureError(404, "not_found", NO_STORY);
  return s;
}

/**
 * Everything the user supplied, as labelled parts (the judge's text A and the extractor's corpus).
 * Feedback texts count as user-supplied facts (SB2-2). A feed question (DQ-3) is NOT the user's
 * words, so it is context for the draft but never part of the corpus.
 * @param {object} story
 * @param {Array<{feedback?:{text?:string|null}}>} rounds earlier rounds
 * @param {{text?:string|null}} [feedback] this request's
 * @param {Array<{answer:string}>} [answers] the story's saved coach answers
 * @returns {Array<{label:string, text:string}>}
 */
export function userCorpus(story, rounds, feedback, answers = []) {
  const parts = [{ label: "your_words", text: story.originalText }];
  // Coach Q&A (2026-12-10): saved answers are the user's own words. The questions are AI-written, so they are not.
  answers.forEach((a, i) => parts.push({ label: `answer_${i + 1}`, text: a.answer }));
  for (const k of ["title", "situation", "task", "action", "result", "impact", "workplace", "roleAtTime"]) if (story[k]) parts.push({ label: k, text: story[k] });
  if (story.skills?.length) parts.push({ label: "skills", text: story.skills.join(", ") });
  [...rounds.map((r) => r.feedback), feedback].forEach((f, i) => {
    if (f?.text) parts.push({ label: `feedback_${i + 1}`, text: f.text });
  });
  return parts;
}

/**
 * Coach v2 (2026-12-10): suggestions and topics are never saved into the story, but they must not plant
 * facts either. Any number or name in a suggested sentence that the user didn't write becomes a blank
 * (___), and a strength, gap or topic that states such a fact is dropped. Mutates and returns `draft`.
 * @param {object} draft a validated story-polish value
 * @param {string[]} corpusParts everything the user supplied
 * @returns {object}
 */
export function scrubCoachNotes(draft, corpusParts) {
  const claimsIn = (s) => extractNewClaims(s, corpusParts);
  const clean = (list) => (list ?? []).filter((s) => claimsIn(s).length === 0);
  draft.textSuggestions = (draft.textSuggestions ?? []).map((s) => {
    let out = s.text;
    for (const c of claimsIn(s.text)) out = out.split(c.text).join(BLANK);
    return { ...s, text: out };
  });
  draft.review = { strengths: clean(draft.review?.strengths), gaps: clean(draft.review?.gaps) };
  draft.relatedTopics = clean(draft.relatedTopics);
  draft.interviewQuestions = draft.interviewQuestions ?? [];
  return draft;
}

/** @param {object} draft @returns {string} the draft's text fields joined */
export function draftText(draft) {
  return DRAFT_FIELDS.map((k) => draft[k]).filter(Boolean).join("\n");
}

/**
 * Polish rounds this user started today (schedule-zone day), from AiCall. Blocked calls don't count.
 * @param {string} userId
 * @returns {Promise<number>}
 */
export async function polishRoundsToday(userId) {
  return prisma.aiCall.count({ where: { userId, feature: STORY_AI_FEATURES.polish, createdAt: { gte: startOfLocalDay() }, outcome: { not: "budget_blocked" } } });
}

/**
 * Can this user use the story coach at all? False when AI isn't configured or their budget is $0.
 * @param {{role:string, aiDailyBudgetCents:number|null}} user
 * @returns {boolean}
 */
export function storyAiAvailable(user) {
  return aiBackend() !== "none" && userBudgetCents(user) > 0;
}

/**
 * Throw the right error when the coach can't run: no AI key on the server (503 `ai_not_configured`, so
 * nobody is told their account is the problem) or a $0 budget (403 `ai_story_unavailable`).
 * @param {{role:string, aiDailyBudgetCents:number|null}} user
 */
export function assertStoryAi(user) {
  if (aiBackend() === "none") throw new FeatureError(503, "ai_not_configured");
  if (userBudgetCents(user) <= 0) throw new FeatureError(403, "ai_story_unavailable", UNAVAILABLE);
}

/** Map an AiError to the FeatureError the story routes return (also used by answers.js). */
export function aiFailure(err) {
  if (!(err instanceof AiError)) return err;
  if (err.kind === "BUDGET") {
    return err.code === "ai_busy"
      ? new FeatureError(429, "ai_busy", undefined, { retryAfter: err.retryAfter ?? 30 })
      : new FeatureError(429, "ai_budget_reached", undefined, { retryAfter: err.retryAfter ?? secondsUntilLocalMidnight() });
  }
  if (err.kind === "REFUSAL") return new FeatureError(422, "ai_refused", "The AI declined to draft this story. Try different feedback, or edit the story yourself.");
  if (err.kind === "INVALID_OUTPUT") return new FeatureError(502, "invalid_output", "The AI's draft didn't come out right. Try again.");
  return new FeatureError(503, "ai_unavailable", "The AI service isn't available right now. Try again in a few minutes.");
}

async function runJudge({ userId, corpus, text, deadlineAt, signal }) {
  const left = deadlineAt - Date.now();
  if (left < JUDGE_MIN_MS) return { claims: [], unavailable: true };
  try {
    const prompt = buildJudgePrompt({ sourceParts: corpus, draftText: text });
    const res = await runText({
      tier: "fast", feature: STORY_AI_FEATURES.judge, userId, ...prompt, maxTokens: 1500, effort: "low",
      outputSchema: storyJudgeSchema, deadlineAt: Math.min(deadlineAt, Date.now() + JUDGE_MAX_MS), signal,
    });
    return { claims: res.json.claims, unavailable: false };
  } catch {
    // Refusal, outage, invalid output or budget: degrade to rules-only, flagged (never a silent pass).
    return { claims: [], unavailable: true };
  }
}

/**
 * Run one polish round: draft, truthfulness check, append to the session.
 * @param {{id:string, role:string, aiDailyBudgetCents:number|null}} user
 * @param {string} storyId
 * @param {{chips:string[], text:string|null}} feedback validated
 * @param {{signal?:AbortSignal, now?:number}} [options]
 * @returns {Promise<{session:object}>}
 * @throws {FeatureError} 404, 403 ai_story_unavailable, 409 polish_round_limit, 429 polish_daily_limit / ai_budget_reached / ai_busy, 422/502/503 AI failures
 */
export async function polishStory(user, storyId, feedback, { signal } = {}) {
  const startedAt = Date.now();
  const story = await ownStory(user.id, storyId);
  // DQ-3: a question saved from the feed needs the user's own answer before the AI can shape it.
  if (!story.originalText.trim()) throw new FeatureError(400, "invalid_input", "Write your answer first.", { field: "originalText" });
  const session = readSession(story.polishSession);
  const rounds = session?.rounds ?? [];
  // ADMIN LIMIT POLICY: admins skip the round and daily limits; budget, one call in flight and the
  // fact checks still apply to them.
  const limited = limitsApply(user);
  const total = session?.total ?? 0;
  if (limited && total >= POLISH_MAX_ROUNDS) throw new FeatureError(409, "polish_round_limit", "Save or discard this draft first.");
  assertStoryAi(user);
  if (story.originalText.length > STORY_LIMITS.text) throw new FeatureError(400, "invalid_input", "Shorten your story to 8,000 characters first.", { field: "originalText" });
  if (limited && (await polishRoundsToday(user.id)) >= POLISH_DAILY_LIMIT) {
    const retryAfter = secondsUntilLocalMidnight();
    throw new FeatureError(429, "polish_daily_limit", `You've used today's ${POLISH_DAILY_LIMIT} AI drafts. You can draft again tomorrow.`, { retryAfter });
  }

  const deadlineAt = startedAt + POLISH_BUDGET_MS;
  const answers = await prisma.storyAnswer.findMany({ where: { storyId: story.id, userId: user.id }, orderBy: { createdAt: "asc" }, select: { question: true, answer: true } });
  let draft;
  try {
    const prompt = buildPolishPrompt({ story, rounds, feedback, answers });
    const res = await runText({
      tier: "strong", feature: STORY_AI_FEATURES.polish, userId: user.id, ...prompt, maxTokens: 4000, effort: "medium",
      outputSchema: polishSchema, deadlineAt: Math.min(deadlineAt, startedAt + POLISH_DRAFT_MS), signal,
    });
    draft = res.json;
  } catch (err) {
    throw aiFailure(err);
  }
  if (!draft.title) draft.title = story.title;

  const corpus = userCorpus(story, rounds, feedback, answers);
  scrubCoachNotes(draft, corpus.map((p) => p.text));
  const text = draftText(draft);
  const rules = extractNewClaims(text, corpus.map((p) => p.text));
  const judge = await runJudge({ userId: user.id, corpus, text, deadlineAt, signal });
  const newClaims = mergeClaims(rules, judge.claims, POLISH_CAPS.claims);

  const round = { feedback, draft, newClaims, judgeUnavailable: judge.unavailable, createdAt: new Date().toISOString() };
  const next = { status: "OPEN", total: total + 1, rounds: [...rounds, round].slice(-SESSION_ROUNDS_STORED) };
  const res = await prisma.story.updateMany({ where: { id: story.id, userId: user.id }, data: { polishSession: next } });
  if (res.count === 0) throw new FeatureError(404, "not_found", NO_STORY);
  return { session: sessionView(next) };
}

/**
 * Save a draft round into the story (SB2-3). Removed claims are deleted from the draft text
 * deterministically (`removeClaimFrom`); a claim whose words aren't found verbatim is returned in
 * `notRemoved` so the user can edit it in the editor. `originalText` is never written.
 * @param {string} userId
 * @param {string} storyId
 * @param {{round:number|null, keep:string[], remove:string[]}} input validated
 * @returns {Promise<{story:object, notRemoved:string[]}>}
 */
export async function acceptPolish(userId, storyId, { round, keep, remove }) {
  return prisma.$transaction(async (tx) => {
    const story = await ownStory(userId, storyId, tx);
    const session = readSession(story.polishSession);
    if (!session) throw new FeatureError(404, "not_found", "There's no AI draft for this story. Start one first.");
    const n = round ?? session.total;
    const chosen = session.rounds[roundIndex(session, n)];
    if (!chosen) throw new FeatureError(400, "invalid_input", "Choose a draft round from this session.", { field: "round" });
    const keepSet = new Set(keep.map((s) => s.toLowerCase()));
    const removeSet = new Set(remove.map((s) => s.toLowerCase()));
    const unresolved = chosen.newClaims.filter((c) => !keepSet.has(c.text.toLowerCase()) && !removeSet.has(c.text.toLowerCase()));
    if (unresolved.length) throw new FeatureError(409, "polish_unresolved", undefined, { unresolved: unresolved.map((c) => c.text) });

    const draft = { ...chosen.draft };
    const notRemoved = [];
    for (const claim of chosen.newClaims.filter((c) => removeSet.has(c.text.toLowerCase()))) {
      let hit = false;
      for (const k of DRAFT_FIELDS) {
        const r = removeClaimFrom(draft[k], claim.text);
        if (r.removed) {
          draft[k] = r.value;
          hit = true;
        }
      }
      if (!hit) notRemoved.push(claim.text);
    }

    const prev = { title: story.title, situation: story.situation, task: story.task, action: story.action, result: story.result, impact: story.impact, tags: story.tags, aiPolishedAt: story.aiPolishedAt?.toISOString() ?? null };
    const tags = [...new Set([...story.tags, ...(draft.suggestedTags ?? [])])].slice(0, STORY_LIMITS.tags);
    const cap = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
    const data = {
      title: cap(draft.title, STORY_LIMITS.title) ?? story.title,
      situation: cap(draft.situation, STORY_LIMITS.star),
      task: cap(draft.task, STORY_LIMITS.star),
      action: cap(draft.action, STORY_LIMITS.star),
      result: cap(draft.result, STORY_LIMITS.star),
      impact: cap(draft.impact, STORY_LIMITS.impact),
      tags,
      prevStarJson: prev,
      aiPolishedAt: new Date(),
      polishSession: Prisma.DbNull,
    };
    await tx.story.updateMany({ where: { id: story.id, userId }, data });
    const saved = await tx.story.findFirst({ where: { id: story.id, userId } });
    return { story: storyView(saved), notRemoved };
  });
}

/**
 * Undo the last saved polish (one level, SB2-3): restore the previous STAR fields, title and tags.
 * @param {string} userId
 * @param {string} storyId
 * @returns {Promise<{story:object}>}
 */
export async function undoPolish(userId, storyId) {
  return prisma.$transaction(async (tx) => {
    const story = await ownStory(userId, storyId, tx);
    const prev = story.prevStarJson;
    if (!prev || typeof prev !== "object") throw new FeatureError(400, "invalid_input", "There's no AI polish to undo on this story.");
    const str = (v) => (typeof v === "string" ? v : null);
    await tx.story.updateMany({
      where: { id: story.id, userId },
      data: {
        title: str(prev.title) ?? story.title,
        situation: str(prev.situation), task: str(prev.task), action: str(prev.action), result: str(prev.result), impact: str(prev.impact),
        tags: Array.isArray(prev.tags) ? prev.tags.filter((t) => typeof t === "string") : story.tags,
        aiPolishedAt: typeof prev.aiPolishedAt === "string" ? new Date(prev.aiPolishedAt) : null,
        prevStarJson: Prisma.DbNull,
      },
    });
    return { story: storyView(await tx.story.findFirst({ where: { id: story.id, userId } })) };
  });
}

/**
 * Discard the open session (SB2-3). Idempotent.
 * @param {string} userId
 * @param {string} storyId
 * @returns {Promise<{ok:true}>}
 */
export async function discardPolish(userId, storyId) {
  const res = typeof storyId === "string" ? await prisma.story.updateMany({ where: { id: storyId, userId }, data: { polishSession: Prisma.DbNull } }) : { count: 0 };
  if (res.count === 0) throw new FeatureError(404, "not_found", NO_STORY);
  return { ok: true };
}
