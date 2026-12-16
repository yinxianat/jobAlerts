/**
 * Skill Mall "Sample stories" (owner request 2026-12-16, TEAM-BRIEF "SKILL MALL: SAMPLE STORIES"): AI-written
 * fictional people like the user (role, skills, level, career goal), each with the cards that matter for their
 * role and short stories that show them. One saved set per user; making a new set replaces it. Owner-scoped:
 * only the signed-in user's profile, preferences and story titles go into the prompt.
 *
 * Writing a set takes the strong model a minute or two, longer than a phone or a proxy keeps a quiet request
 * open (the owner saw "You're offline", 2026-12-16). So POST only starts a `mall.avatars` work item and answers
 * 202 at once; the worker writes the set; the page polls GET until the status is "ready" or "failed".
 */
import prisma from "../db.js";
import { FeatureError } from "../catalog/error-codes.js";
import { STORY_TAG_KEYS } from "../catalog/stories.js";
import { runText } from "../ai/client.js";
import { enqueue, withUserWorkLock } from "../jobs/queue.js";
import { logger } from "../logger.js";
import { limitsApply } from "../auth/limit-policy.js";
import { secondsUntilLocalMidnight, startOfLocalDay } from "../time.js";
import { AVATAR_INPUT, buildAvatarsPrompt, skillAvatarsSchema } from "../ai/prompts/skill-avatars.js";
import { aiFailure, assertStoryAi } from "../stories/polish.js";
import { cleanText } from "../stories/validate.js";

/** AiCall feature for sample-story sets, and sets per user per day (admins exempt). */
export const AVATARS_AI_FEATURE = "mall.avatars";
export const AVATARS_DAILY_LIMIT = 5;
/** Work item type, and its per-user dedupe key (one set in the works at a time). */
export const AVATARS_WORK_TYPE = "mall.avatars";
const dedupeKey = (userId) => `avatars:${userId}`;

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

function setView(row, status = row?.status) {
  if (!row) return null;
  return {
    goal: row.goal,
    avatars: Array.isArray(row.avatars) ? row.avatars : [],
    status,
    errorCode: status === "failed" ? row.errorCode ?? "avatars_failed" : null,
    createdAt: row.createdAt,
  };
}

async function activeItem(userId, db = prisma) {
  return db.workItem.findFirst({ where: { type: AVATARS_WORK_TYPE, dedupeKey: dedupeKey(userId), status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true } });
}

/**
 * GET /api/mall/samples → {set:{goal, avatars, status, errorCode, createdAt}|null, profileFilled}. Read-only: a
 * "generating" set whose work item is gone (worker crash or timeout) is reported as failed.
 * @param {string} userId
 */
export async function getAvatarSet(userId) {
  const [row, profile] = await Promise.all([
    prisma.skillAvatarSet.findUnique({ where: { userId } }),
    prisma.profile.findUnique({ where: { userId }, select: { titles: true, skills: true } }),
  ]);
  let status = row?.status;
  if (status === "generating" && !(await activeItem(userId))) status = "failed";
  return { set: setView(row, status), profileFilled: Boolean(profile && (profile.titles.length || profile.skills.length)) };
}

/** @returns {Promise<number>} sets made today (schedule-zone day); budget-blocked calls don't count */
export async function avatarSetsToday(userId) {
  return prisma.aiCall.count({ where: { userId, feature: AVATARS_AI_FEATURE, createdAt: { gte: startOfLocalDay() }, outcome: { not: "budget_blocked" } } });
}

/**
 * POST /api/mall/samples {goal?} → 202 {set}: starts writing a new set (the saved people stay until it's done).
 * A second POST while one is in the works returns the same one.
 * @param {{id:string, role:string, aiDailyBudgetCents:number|null}} user
 * @param {{goal:string|null}} input
 * @throws {FeatureError} 403/503 story AI errors; 429 avatars_daily_limit; WorkError too_many_active_work
 */
export async function startAvatarSet(user, { goal }) {
  assertStoryAi(user);
  if (limitsApply(user) && (await avatarSetsToday(user.id)) >= AVATARS_DAILY_LIMIT) {
    throw new FeatureError(429, "avatars_daily_limit", undefined, { retryAfter: secondsUntilLocalMidnight() });
  }
  const row = await withUserWorkLock(user.id, async (tx) => {
    const existing = await tx.skillAvatarSet.findUnique({ where: { userId: user.id } });
    if (existing?.status === "generating" && (await activeItem(user.id, tx))) return existing;
    const data = { goal, status: "generating", errorCode: null };
    const saved = await tx.skillAvatarSet.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data });
    await enqueue(AVATARS_WORK_TYPE, { userId: user.id }, { tx, requestedById: user.id, dedupeKey: dedupeKey(user.id) });
    return saved;
  });
  return { set: setView(row) };
}

/**
 * The worker's half (`mall.avatars {userId}`): writes the set and marks it ready, or marks it failed with the
 * error's code. Never throws for an AI failure (one attempt only: a retry would charge twice).
 * @param {{userId:string}} payload
 * @param {{signal?:AbortSignal, deadlineAt?:number}} [ctx]
 * @returns {Promise<{status:string|null, people:number}>}
 */
export async function runAvatarGeneration({ userId }, { signal, deadlineAt } = {}) {
  const set = await prisma.skillAvatarSet.findUnique({ where: { userId } });
  if (set?.status !== "generating") return { status: set?.status ?? null, people: 0 };
  let avatars = null;
  let errorCode = null;
  try {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return { status: null, people: 0 };
    assertStoryAi(user);
    const [profile, prefs, stories] = await Promise.all([
      prisma.profile.findUnique({ where: { userId }, select: { titles: true, skills: true, seniorities: true, roleFamilies: true } }),
      prisma.feedPreference.findUnique({ where: { userId }, select: { techStack: true, level: true, roles: true, industries: true } }),
      prisma.story.findMany({ where: { userId }, orderBy: { updatedAt: "desc" }, take: 300, select: { title: true, tags: true } }),
    ]);
    const started = new Set(stories.flatMap((s) => s.tags)); // the prompt itself gets the newest 40 titles
    const gaps = STORY_TAG_KEYS.filter((k) => !started.has(k));
    const res = await runText({
      tier: "strong", feature: AVATARS_AI_FEATURE, userId, ...buildAvatarsPrompt({ profile, prefs, goal: set.goal, stories, gaps }),
      maxTokens: 8000, effort: "medium", outputSchema: skillAvatarsSchema, deadlineAt: Number.isFinite(deadlineAt) ? deadlineAt : Date.now() + 170_000, signal,
    });
    avatars = res.json.avatars;
  } catch (err) {
    const mapped = aiFailure(err);
    errorCode = typeof mapped?.code === "string" ? mapped.code : "avatars_failed";
    // Fixed message; kind and code only (no prompt or output text).
    logger.warn("mall", "Sample stories failed", { kind: err?.kind ?? err?.name, code: errorCode });
  }
  const data = avatars ? { avatars, status: "ready", errorCode: null, createdAt: new Date() } : { status: "failed", errorCode };
  // Only the set this item started: a newer POST can't be overwritten by an older item.
  await prisma.skillAvatarSet.updateMany({ where: { userId, status: "generating" }, data });
  return { status: data.status, people: avatars?.length ?? 0 };
}
