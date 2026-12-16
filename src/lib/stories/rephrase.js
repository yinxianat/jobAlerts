/**
 * Simple story view: "Rephrase with AI coach" (owner request 2026-12-16, TEAM-BRIEF "SIMPLE STORY VIEW").
 * One synchronous strong-tier call. Saves nothing: the user edits the suggested title and final draft and saves
 * them with the story's normal PATCH (`title`, `finalText`).
 *
 * The truthfulness check is the deterministic extractor (claims.js) over everything the user supplied: the words
 * sent now, the saved story text, workplace, role, skills and coach answers. Anything else in the title or draft
 * (a number, a name, a technology) comes back in `newClaims`, shown as "Check these" before saving.
 * Budget $0 or no key → the usual story AI errors; 30 a day per user (admins exempt).
 */
import prisma from "../db.js";
import { FeatureError } from "../catalog/error-codes.js";
import { runText } from "../ai/client.js";
import { limitsApply } from "../auth/limit-policy.js";
import { secondsUntilLocalMidnight, startOfLocalDay } from "../time.js";
import { buildRephrasePrompt, storyRephraseSchema } from "../ai/prompts/story-rephrase.js";
import { extractNewClaims } from "./claims.js";
import { aiFailure, assertStoryAi } from "./polish.js";
import { REPHRASE_AI_FEATURE, REPHRASE_DAILY_LIMIT, REPHRASE_DEADLINE_MS } from "./rephrase-shared.js";

const NO_STORY = "This story doesn't exist or was deleted.";

/**
 * @param {string} userId
 * @returns {Promise<number>} rephrases started today (schedule-zone day); budget-blocked calls don't count
 */
export async function rephrasesToday(userId) {
  return prisma.aiCall.count({ where: { userId, feature: REPHRASE_AI_FEATURE, createdAt: { gte: startOfLocalDay() }, outcome: { not: "budget_blocked" } } });
}

/**
 * @param {{id:string, role:string, aiDailyBudgetCents:number|null}} user
 * @param {string} storyId
 * @param {{text:string, style:string|null}} input validated
 * @param {{signal?:AbortSignal}} [options]
 * @returns {Promise<{rephrase:{title:string, draft:string, wordings:Array<{yours:string, better:string, why:string}>, newClaims:string[],
 *   fit:{card:string|null, verdict:"fits"|"partly"|"no"|null, reason:string, best:string[]}, cardTips:string[]}}>}
 * @throws {FeatureError} 404 not_found; 403 ai_story_unavailable; 503 ai_not_configured; 429 rephrase_daily_limit /
 *   ai_budget_reached / ai_busy; 422/502/503 AI failures
 */
export async function rephraseStory(user, storyId, { text, style, card = null }, { signal } = {}) {
  const story = typeof storyId === "string" ? await prisma.story.findFirst({ where: { id: storyId, userId: user.id } }) : null;
  if (!story) throw new FeatureError(404, "not_found", NO_STORY);
  assertStoryAi(user);
  if (limitsApply(user) && (await rephrasesToday(user.id)) >= REPHRASE_DAILY_LIMIT) {
    throw new FeatureError(429, "rephrase_daily_limit", undefined, { retryAfter: secondsUntilLocalMidnight() });
  }

  let out;
  try {
    const prompt = buildRephrasePrompt({ text, style, card, story });
    const res = await runText({
      tier: "strong", feature: REPHRASE_AI_FEATURE, userId: user.id, ...prompt, maxTokens: 3000, effort: "medium",
      outputSchema: storyRephraseSchema, deadlineAt: Date.now() + REPHRASE_DEADLINE_MS, signal,
    });
    out = res.json;
  } catch (err) {
    throw aiFailure(err);
  }

  const answers = await prisma.storyAnswer.findMany({ where: { storyId: story.id, userId: user.id }, select: { answer: true } });
  const corpus = [text, story.originalText, story.workplace, story.roleAtTime, story.skills?.join(", "), ...answers.map((a) => a.answer)].filter(Boolean);
  const newClaims = extractNewClaims(`${out.title}\n${out.draft}`, corpus).map((c) => c.text);
  // Card fit (Skill Mall): a verdict only for a named card; tips can't state facts the user didn't give.
  const fit = { card, verdict: card ? (out.fit.verdict ?? "partly") : null, reason: card ? out.fit.reason : "", best: out.fit.best.filter((k) => k !== card || out.fit.verdict === "fits") };
  const cardTips = card ? out.cardTips.filter((t) => extractNewClaims(t, corpus).length === 0) : [];
  return { rephrase: { title: out.title || story.title, draft: out.draft, wordings: out.wordings, newClaims, fit, cardTips } };
}
