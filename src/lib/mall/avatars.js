/**
 * Skill Mall "Sample stories" (owner request 2026-12-16, TEAM-BRIEF "SKILL MALL: SAMPLE STORIES"): AI-written
 * fictional people like the user (role, skills, level, career goal), each with the cards that matter for their
 * role and their stories (about them, how they practiced, interview answers with highlighted key phrases). One
 * saved set per user: "new" replaces it, "more_people" adds 2 people, "more_stories" adds 3 stories to one person
 * (owner request 2026-12-16: "give me more of them and more stories"). Owner-scoped:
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
import { randomUUID } from "node:crypto";
import { AVATAR_INPUT, AVATAR_MODES, AVATAR_TOTALS, buildAvatarsPrompt, skillAvatarStoriesSchema, skillAvatarsSchema } from "../ai/prompts/skill-avatars.js";
import { aiFailure, assertStoryAi } from "../stories/polish.js";
import { cleanText } from "../stories/validate.js";

/** AiCall feature for sample-story sets, and sets per user per day (admins exempt). */
export const AVATARS_AI_FEATURE = "mall.avatars";
export const AVATARS_DAILY_LIMIT = 15;
/** Work item type, and its per-user dedupe key (one ask in the works at a time). */
export const AVATARS_WORK_TYPE = "mall.avatars";
const dedupeKey = (userId) => `avatars:${userId}`;

/**
 * Body of POST /api/mall/samples: `{mode?: "new"|"more_people"|"more_stories", goal?: string ≤ 200, work?: string ≤ 3000,
 * personId?}`. `work` is admin-only (owner decision 2026-12-16; ignored for other users). The goal and work are used by "new" only (more people and stories keep the saved ones);
 * "more_stories" needs the person's id.
 * @param {unknown} body
 * @returns {{ok:true, value:{mode:string, goal:string|null, work:string|null, personId:string|null}} | {ok:false, field:string, message:string}}
 */
export function validateAvatarsRequest(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const mode = b.mode ?? "new";
  if (!AVATAR_MODES.includes(mode)) return { ok: false, field: "mode", message: "Choose what to make: new people, more people or more stories." };
  let personId = null;
  if (mode === "more_stories") {
    if (typeof b.personId !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(b.personId)) return { ok: false, field: "personId", message: "Choose a person first." };
    personId = b.personId;
  }
  const text = (field, max, what) => {
    const raw = b[field] ?? null;
    if (raw === null) return { value: null };
    if (typeof raw !== "string" || raw.includes("\u0000")) return { error: { ok: false, field, message: `Write your ${what} as plain text.` } };
    const v = cleanText(raw).trim();
    if (v.length > max) return { error: { ok: false, field, message: `Keep your ${what} under ${max.toLocaleString("en-US")} characters.` } };
    return { value: v || null };
  };
  const goal = text("goal", AVATAR_INPUT.goal, "goal");
  if (goal.error) return goal.error;
  const work = text("work", AVATAR_INPUT.work, "work description");
  if (work.error) return work.error;
  return { ok: true, value: { mode, goal: goal.value, work: work.value, personId } };
}

/** Saved people with ids and story fields filled in (sets saved before 2026-12-16's update have neither). */
export function normalizePeople(avatars) {
  return (Array.isArray(avatars) ? avatars : []).map((a, i) => ({
    ...a,
    id: typeof a?.id === "string" ? a.id : `p${i}`,
    stories: (Array.isArray(a?.stories) ? a.stories : []).map((st) => ({ ...st, kind: st.kind ?? "interview", phrases: Array.isArray(st.phrases) ? st.phrases : [], cards: Array.isArray(st.cards) ? st.cards : [] })),
  }));
}

const newId = () => randomUUID().replaceAll("-", "").slice(0, 10);

function setView(row, status = row?.status, item = null) {
  if (!row) return null;
  const generating = status === "generating";
  return {
    goal: row.goal,
    work: row.work ?? null,
    avatars: normalizePeople(row.avatars),
    status,
    job: generating && row.job && typeof row.job === "object" ? { mode: row.job.mode ?? "new", personId: row.job.personId ?? null } : null,
    // While generating: "queued" (waiting for the background worker) or "running", and how long it has waited,
    // so the page can say when the worker isn't picking tasks up instead of spinning forever.
    phase: generating && item ? (item.status === "RUNNING" ? "running" : "queued") : null,
    waitedMs: generating && item ? Math.max(0, Date.now() - new Date(item.createdAt).getTime()) : null,
    errorCode: status === "failed" ? row.errorCode ?? "avatars_failed" : null,
    createdAt: row.createdAt,
    limits: AVATAR_TOTALS,
  };
}

async function activeItem(userId, db = prisma) {
  return db.workItem.findFirst({ where: { type: AVATARS_WORK_TYPE, dedupeKey: dedupeKey(userId), status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true, status: true, createdAt: true } });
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
  const item = status === "generating" ? await activeItem(userId) : null;
  if (status === "generating" && !item) status = "failed";
  return { set: setView(row, status, item), profileFilled: Boolean(profile && (profile.titles.length || profile.skills.length)) };
}

/** @returns {Promise<number>} sets made today (schedule-zone day); budget-blocked calls don't count */
export async function avatarSetsToday(userId) {
  return prisma.aiCall.count({ where: { userId, feature: AVATARS_AI_FEATURE, createdAt: { gte: startOfLocalDay() }, outcome: { not: "budget_blocked" } } });
}

/**
 * POST /api/mall/samples {mode?, goal?, personId?} → 202 {set}: starts writing (the saved people stay until it's
 * done). A second POST while one is in the works returns that one. With no people yet, "more_people" makes a new set.
 * @param {{id:string, role:string, aiDailyBudgetCents:number|null}} user
 * @param {{mode:string, goal:string|null, work?:string|null, personId:string|null}} input
 * @throws {FeatureError} 403/503 story AI errors; 429 avatars_daily_limit; 404 the person is gone; 409 avatars_full;
 *   WorkError too_many_active_work
 */
export async function startAvatarSet(user, { mode = "new", goal = null, work = null, personId = null }) {
  assertStoryAi(user);
  if (limitsApply(user) && (await avatarSetsToday(user.id)) >= AVATARS_DAILY_LIMIT) {
    throw new FeatureError(429, "avatars_daily_limit", undefined, { retryAfter: secondsUntilLocalMidnight() });
  }
  const row = await withUserWorkLock(user.id, async (tx) => {
    const existing = await tx.skillAvatarSet.findUnique({ where: { userId: user.id } });
    if (existing?.status === "generating" && (await activeItem(user.id, tx))) return existing; // already on its way
    const people = normalizePeople(existing?.avatars);
    const ask = people.length ? mode : mode === "more_stories" ? null : "new";
    if (!ask) throw new FeatureError(404, "not_found", "Make sample stories first.");
    if (ask === "more_people" && people.length >= AVATAR_TOTALS.people) throw new FeatureError(409, "avatars_full");
    if (ask === "more_stories") {
      const person = people.find((p) => p.id === personId);
      if (!person) throw new FeatureError(404, "not_found", "This person isn't in your sample stories any more.");
      if (person.stories.length >= AVATAR_TOTALS.storiesPerPerson) throw new FeatureError(409, "avatars_full");
    }
    const data = { status: "generating", errorCode: null, job: { mode: ask, ...(ask === "more_stories" ? { personId } : {}) }, ...(ask === "new" ? { goal, work: user.role === "ADMIN" ? work : null } : {}) };
    const saved = await tx.skillAvatarSet.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data });
    await enqueue(AVATARS_WORK_TYPE, { userId: user.id }, { tx, requestedById: user.id, dedupeKey: dedupeKey(user.id) });
    return saved;
  });
  return { set: setView(row, row.status, await activeItem(user.id)) };
}

const TOKENS = { new: 12_000, more_people: 8_000, more_stories: 4_000 };

/**
 * The worker's half (`mall.avatars {userId}`): does the saved ask (`job`) and marks the set ready, or marks it
 * failed with the error's code. Never throws for an AI failure (one attempt only: a retry would charge twice).
 * @param {{userId:string}} payload
 * @param {{signal?:AbortSignal, deadlineAt?:number}} [ctx]
 * @returns {Promise<{status:string|null, mode?:string, added:number}>}
 */
export async function runAvatarGeneration({ userId }, { signal, deadlineAt } = {}) {
  const set = await prisma.skillAvatarSet.findUnique({ where: { userId } });
  if (set?.status !== "generating") return { status: set?.status ?? null, added: 0 };
  const mode = AVATAR_MODES.includes(set.job?.mode) ? set.job.mode : "new";
  let people = normalizePeople(set.avatars);
  let added = 0;
  let errorCode = null;
  try {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return { status: null, added: 0 };
    assertStoryAi(user);
    const person = mode === "more_stories" ? people.find((p) => p.id === set.job?.personId) : null;
    if (mode === "more_stories" && !person) throw new FeatureError(404, "not_found", "This person isn't in your sample stories any more.");
    const [profile, prefs, stories] = await Promise.all([
      prisma.profile.findUnique({ where: { userId }, select: { titles: true, skills: true, seniorities: true, roleFamilies: true } }),
      prisma.feedPreference.findUnique({ where: { userId }, select: { techStack: true, level: true, roles: true, industries: true } }),
      prisma.story.findMany({ where: { userId }, orderBy: { updatedAt: "desc" }, take: 300, select: { title: true, tags: true } }),
    ]);
    const started = new Set(stories.flatMap((s) => s.tags)); // the prompt itself gets the newest 40 titles
    const gaps = STORY_TAG_KEYS.filter((k) => !started.has(k));
    const res = await runText({
      tier: "strong", feature: AVATARS_AI_FEATURE, userId,
      ...buildAvatarsPrompt({ mode, profile, prefs, goal: set.goal, work: user.role === "ADMIN" ? set.work : null, stories, gaps, people, person }),
      maxTokens: TOKENS[mode], effort: "medium", outputSchema: mode === "more_stories" ? skillAvatarStoriesSchema : skillAvatarsSchema,
      deadlineAt: Number.isFinite(deadlineAt) ? deadlineAt : Date.now() + 290_000, signal,
    });
    if (mode === "more_stories") {
      const room = AVATAR_TOTALS.storiesPerPerson - person.stories.length;
      const more = res.json.stories.slice(0, Math.max(0, room));
      added = more.length;
      people = people.map((p) => (p.id === person.id ? { ...p, stories: [...p.stories, ...more] } : p));
    } else {
      const fresh = res.json.avatars.map((a) => ({ ...a, id: newId() }));
      const kept = mode === "new" ? [] : people;
      const more = fresh.slice(0, Math.max(0, AVATAR_TOTALS.people - kept.length));
      added = more.length;
      people = [...kept, ...more];
    }
  } catch (err) {
    const mapped = aiFailure(err);
    errorCode = typeof mapped?.code === "string" ? mapped.code : "avatars_failed";
    // Fixed message; kind and code only (no prompt or output text).
    logger.warn("mall", "Sample stories failed", { kind: err?.kind ?? err?.name, code: errorCode, mode });
  }
  const data = errorCode
    ? { status: "failed", errorCode, job: null }
    : { avatars: people, status: "ready", errorCode: null, job: null, ...(mode === "new" ? { createdAt: new Date() } : {}) };
  // Only the ask this item started: a newer POST can't be overwritten by an older item.
  await prisma.skillAvatarSet.updateMany({ where: { userId, status: "generating" }, data });
  return { status: data.status, mode, added };
}
