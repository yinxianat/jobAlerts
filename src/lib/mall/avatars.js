/**
 * Skill Mall "Sample stories" (owner request 2026-12-16, TEAM-BRIEF "SKILL MALL: SAMPLE STORIES"): AI-written
 * fictional people like the user (role, skills, level, career goal), each with the cards that matter for their
 * role and short stories that show them. One saved set per user; making a new set replaces it. Owner-scoped:
 * only the signed-in user's profile, preferences and story titles go into the prompt.
 */
import prisma from "../db.js";
import { FeatureError } from "../catalog/error-codes.js";
import { STORY_TAG_KEYS } from "../catalog/stories.js";
import { runText } from "../ai/client.js";
import { limitsApply } from "../auth/limit-policy.js";
import { secondsUntilLocalMidnight, startOfLocalDay } from "../time.js";
import { AVATAR_INPUT, buildAvatarsPrompt, skillAvatarsSchema } from "../ai/prompts/skill-avatars.js";
import { aiFailure, assertStoryAi } from "../stories/polish.js";
import { cleanText } from "../stories/validate.js";

/** AiCall feature for sample-story sets, and sets per user per day (admins exempt). */
export const AVATARS_AI_FEATURE = "mall.avatars";
export const AVATARS_DAILY_LIMIT = 5;
const AVATARS_DEADLINE_MS = 90_000;

/**
 * Body of POST /api/mall/samples: `{goal?: string ≤ 200}`.
 * @param {unknown} body
 * @returns {{ok:true, value:{goal:string|null}} | {ok:false, field:string, message:string}}
 */
export function validateAvatarsRequest(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const raw = b.goal ?? null;
  if (raw === null) return { ok: true, value: { goal: null } };
  if (typeof raw !== "string" || raw.includes("\u0000")) return { ok: false, field: "goal", message: "Write your career goal as plain text." };
  const goal = cleanText(raw).trim();
  if (goal.length > AVATAR_INPUT.goal) return { ok: false, field: "goal", message: `Keep your goal under ${AVATAR_INPUT.goal} characters.` };
  return { ok: true, value: { goal: goal || null } };
}

function setView(row) {
  if (!row) return null;
  return { goal: row.goal, avatars: Array.isArray(row.avatars) ? row.avatars : [], createdAt: row.createdAt };
}

/**
 * GET /api/mall/samples → {set:{goal, avatars, createdAt}|null, profileFilled}
 * @param {string} userId
 */
export async function getAvatarSet(userId) {
  const [row, profile] = await Promise.all([
    prisma.skillAvatarSet.findUnique({ where: { userId } }),
    prisma.profile.findUnique({ where: { userId }, select: { titles: true, skills: true } }),
  ]);
  return { set: setView(row), profileFilled: Boolean(profile && (profile.titles.length || profile.skills.length)) };
}

/** @returns {Promise<number>} sets made today (schedule-zone day); budget-blocked calls don't count */
export async function avatarSetsToday(userId) {
  return prisma.aiCall.count({ where: { userId, feature: AVATARS_AI_FEATURE, createdAt: { gte: startOfLocalDay() }, outcome: { not: "budget_blocked" } } });
}

/**
 * POST /api/mall/samples {goal?} → {set}: a new set of sample people and stories (replaces the saved one).
 * @param {{id:string, role:string, aiDailyBudgetCents:number|null}} user
 * @param {{goal:string|null}} input
 * @param {{signal?:AbortSignal}} [options]
 * @throws {FeatureError} 403/503 story AI errors; 429 avatars_daily_limit / ai_budget_reached / ai_busy; AI failures
 */
export async function makeAvatarSet(user, { goal }, { signal } = {}) {
  assertStoryAi(user);
  if (limitsApply(user) && (await avatarSetsToday(user.id)) >= AVATARS_DAILY_LIMIT) {
    throw new FeatureError(429, "avatars_daily_limit", undefined, { retryAfter: secondsUntilLocalMidnight() });
  }
  const [profile, prefs, stories] = await Promise.all([
    prisma.profile.findUnique({ where: { userId: user.id }, select: { titles: true, skills: true, seniorities: true, roleFamilies: true } }),
    prisma.feedPreference.findUnique({ where: { userId: user.id }, select: { techStack: true, level: true, roles: true, industries: true } }),
    prisma.story.findMany({ where: { userId: user.id }, orderBy: { updatedAt: "desc" }, take: 300, select: { title: true, tags: true } }),
  ]);
  const started = new Set(stories.flatMap((s) => s.tags)); // the prompt itself gets the newest 40 titles
  const gaps = STORY_TAG_KEYS.filter((k) => !started.has(k));

  let out;
  try {
    const res = await runText({
      tier: "strong", feature: AVATARS_AI_FEATURE, userId: user.id, ...buildAvatarsPrompt({ profile, prefs, goal, stories, gaps }),
      maxTokens: 8000, effort: "medium", outputSchema: skillAvatarsSchema, deadlineAt: Date.now() + AVATARS_DEADLINE_MS, signal,
    });
    out = res.json;
  } catch (err) {
    throw aiFailure(err);
  }
  const data = { goal, avatars: out.avatars };
  const row = await prisma.skillAvatarSet.upsert({
    where: { userId: user.id },
    create: { userId: user.id, ...data },
    update: { ...data, createdAt: new Date() },
  });
  return { set: setView(row) };
}
