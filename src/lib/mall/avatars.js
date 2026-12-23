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
import { runTextWhenFree } from "../ai/when-free.js";
import { cancel, enqueue, withUserWorkLock } from "../jobs/queue.js";
import { ensureInlineRunner } from "../jobs/inline-runner.js";
import { getWorkerStatus } from "../admin/diagnostics.js";
import { logger } from "../logger.js";
import { limitsApply } from "../auth/limit-policy.js";
import { secondsUntilLocalMidnight, startOfLocalDay } from "../time.js";
import { randomUUID } from "node:crypto";
import { AVATAR_INPUT, AVATAR_MODES, AVATAR_TOTALS, AVATAR_TRACKS, DESCRIBE_FIELDS, buildAvatarsPrompt, skillAvatarStoriesSchema, skillAvatarsSchema } from "../ai/prompts/skill-avatars.js";
import { aiFailure, assertStoryAi } from "../stories/polish.js";
import { cleanText } from "../stories/validate.js";

/** AiCall feature for sample-story sets, and sets per user per day (admins exempt). */
export const AVATARS_AI_FEATURE = "mall.avatars";
export const AVATARS_DAILY_LIMIT = 15;
/** Work item type, and its dedupe key (one ask in the works at a time per user and collection). */
export const AVATARS_WORK_TYPE = "mall.avatars";
const dedupeKey = (userId, track) => (track === "me" ? `avatars:${userId}` : `avatars:${userId}:${track}`);

/** Words that mark an AI-related role, skill or career goal (the AI engineering collection's audience). */
export const AI_INTEREST = /\b(ai|a\.i\.|ml|llms?|genai|gen ai|machine learning|deep learning|artificial intelligence|generative|data scien\w*|mlops|nlp|computer vision|prompt engineer\w*)\b/i;

/**
 * Who sees the AI engineering collection (owner decision 2026-12-16): admins always; other users when their
 * profile (titles, skills, role families), interview settings (roles, tech stack) or a career goal they gave here
 * is about AI.
 * @param {{id:string, role:string}} user
 * @param {string|null} [goal] a goal being sent now
 * @returns {Promise<boolean>}
 */
export async function aiTrackAllowed(user, goal = null) {
  if (user.role === "ADMIN") return true;
  if (goal && AI_INTEREST.test(goal)) return true;
  const [profile, prefs, sets] = await Promise.all([
    prisma.profile.findUnique({ where: { userId: user.id }, select: { titles: true, skills: true, roleFamilies: true } }),
    prisma.feedPreference.findUnique({ where: { userId: user.id }, select: { roles: true, techStack: true } }),
    prisma.skillAvatarSet.findMany({ where: { userId: user.id }, select: { goal: true } }),
  ]);
  const words = [...(profile?.titles ?? []), ...(profile?.skills ?? []), ...(profile?.roleFamilies ?? []), ...(prefs?.roles ?? []), ...(prefs?.techStack ?? []), ...sets.map((x) => x.goal ?? "")];
  return words.some((w) => AI_INTEREST.test(w));
}

/** @param {unknown} value @returns {"me"|"ai"|null} */
export function parseTrack(value) {
  const t = value ?? "me";
  return AVATAR_TRACKS.includes(t) ? t : null;
}

async function assertTrack(user, track, goal = null) {
  if (track === "ai" && !(await aiTrackAllowed(user, goal))) {
    throw new FeatureError(403, "ai_track_unavailable");
  }
}

/**
 * Body of POST /api/mall/samples: `{track?: "me"|"ai", mode?: "new"|"more_people"|"more_stories", goal?: string ≤ 200, work?: string ≤ 3000,
 * personId?, storyId?, count?: 1|2, describe?: {title?, level?, stack?, product?, team?, notes?}}`. `count` and
 * `describe` are for "more_people" (owner request 2026-12-18: describe the person you want). `work` is admin-only (owner decision 2026-12-16; ignored for other users). The goal and work are used by "new" only (more people and stories keep the saved ones);
 * "more_stories" needs the person's id.
 * @param {unknown} body
 * @returns {{ok:true, value:{track:string, mode:string, goal:string|null, work:string|null, personId:string|null}} | {ok:false, field:string, message:string}}
 */
export function validateAvatarsRequest(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const track = parseTrack(b.track);
  if (!track) return { ok: false, field: "track", message: "Choose which sample stories: people like you, or AI engineering." };
  const mode = b.mode ?? "new";
  if (!AVATAR_MODES.includes(mode)) return { ok: false, field: "mode", message: "Choose what to make: new people, more people or more stories." };
  let personId = null;
  let storyId = null;
  if (mode === "more_stories" || mode === "redo_person" || mode === "redo_story") {
    if (!isId(b.personId)) return { ok: false, field: "personId", message: "Choose a person first." };
    personId = b.personId;
  }
  if (mode === "redo_story") {
    if (!isId(b.storyId)) return { ok: false, field: "storyId", message: "Choose a story first." };
    storyId = b.storyId;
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
  const count = b.count ?? 2;
  if (count !== 1 && count !== 2) return { ok: false, field: "count", message: "Choose 1 or 2 people." };
  let describe = null;
  if (b.describe != null) {
    if (typeof b.describe !== "object" || Array.isArray(b.describe)) return { ok: false, field: "describe", message: "Describe the person in the boxes." };
    describe = {};
    for (const [key, max] of Object.entries(DESCRIBE_FIELDS)) {
      const raw = b.describe[key] ?? null;
      if (raw === null) continue;
      if (typeof raw !== "string" || raw.includes("\u0000")) return { ok: false, field: `describe.${key}`, message: "Write the description as plain text." };
      const v = cleanText(raw).trim();
      if (v.length > max) return { ok: false, field: `describe.${key}`, message: `Keep this under ${max} characters.` };
      if (v) describe[key] = v;
    }
    if (!Object.keys(describe).length) describe = null;
  }
  return { ok: true, value: { track, mode, goal: goal.value, work: work.value, personId, storyId, ...(mode === "more_people" ? { count, describe } : {}) } };
}

const isId = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v);
const rating = (v) => (v === 1 || v === -1 ? v : 0);

/**
 * Saved people with ids, ratings and story fields filled in (sets saved before these were added lack them).
 * `rating` is the user's like (1), "not for me" (-1) or nothing (0); the page puts liked ones first.
 */
export function normalizePeople(avatars) {
  return (Array.isArray(avatars) ? avatars : []).map((a, i) => ({
    ...a,
    id: typeof a?.id === "string" ? a.id : `p${i}`,
    rating: rating(a?.rating),
    stories: (Array.isArray(a?.stories) ? a.stories : []).map((st, j) => ({
      ...st,
      id: typeof st?.id === "string" ? st.id : `s${j}`,
      rating: rating(st?.rating),
      kind: st.kind ?? "interview",
      phrases: Array.isArray(st.phrases) ? st.phrases : [],
      cards: Array.isArray(st.cards) ? st.cards : [],
    })),
  }));
}

const newId = () => randomUUID().replaceAll("-", "").slice(0, 10);
const withIds = (stories) => stories.map((st) => ({ ...st, id: newId(), rating: 0 }));
const newPerson = (a) => ({ ...a, id: newId(), rating: 0, stories: withIds(a.stories) });

function setView(row, status = row?.status, item = null) {
  if (!row) return null;
  const generating = status === "generating";
  return {
    goal: row.goal,
    work: row.work ?? null,
    avatars: normalizePeople(row.avatars),
    status,
    job:
      generating && row.job && typeof row.job === "object"
        ? { mode: row.job.mode ?? "new", personId: row.job.personId ?? null, storyId: row.job.storyId ?? null, ...(row.job.mode === "more_people" ? { count: row.job.count === 1 ? 1 : 2 } : {}) }
        : null,
    // While generating: "queued" (waiting for the background worker) or "running", and how long it has waited,
    // so the page can say when the worker isn't picking tasks up instead of spinning forever.
    phase: generating && item ? (item.status === "RUNNING" ? "running" : "queued") : null,
    waitedMs: generating && item ? Math.max(0, Date.now() - new Date(item.createdAt).getTime()) : null,
    errorCode: status === "failed" ? row.errorCode ?? "avatars_failed" : null,
    // What the failed ask was, so the page can offer "Try again" for it.
    failed: status === "failed" && row.job && typeof row.job === "object" ? { mode: row.job.mode ?? "new", personId: row.job.personId ?? null, storyId: row.job.storyId ?? null } : status === "failed" ? { mode: "new", personId: null, storyId: null } : null,
    createdAt: row.createdAt,
    limits: AVATAR_TOTALS,
  };
}

async function activeItem(userId, track = "me", db = prisma) {
  return db.workItem.findFirst({ where: { type: AVATARS_WORK_TYPE, dedupeKey: dedupeKey(userId, track), status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true, status: true, createdAt: true } });
}

const setKey = (userId, track) => ({ userId_track: { userId, track } });

/**
 * GET /api/mall/samples?track= → {set:{…}|null, profileFilled, aiTrack:{allowed}}. Read-only: a "generating" set
 * whose work item is gone (worker crash or timeout) is reported as failed.
 * @param {{id:string, role:string}} user
 * @param {"me"|"ai"} [track]
 * @throws {FeatureError} 403 ai_track_unavailable for the AI collection without access
 */
export async function getAvatarSet(user, track = "me") {
  const allowed = await aiTrackAllowed(user);
  if (track === "ai" && !allowed) throw new FeatureError(403, "ai_track_unavailable");
  const userId = user.id;
  const [row, profile] = await Promise.all([
    prisma.skillAvatarSet.findUnique({ where: setKey(userId, track) }),
    prisma.profile.findUnique({ where: { userId }, select: { titles: true, skills: true } }),
  ]);
  let status = row?.status;
  const item = status === "generating" ? await activeItem(userId, track) : null;
  if (status === "generating" && !item) status = "failed";
  const out = { set: setView(row, status, item), profileFilled: Boolean(profile && (profile.titles.length || profile.skills.length)), aiTrack: { allowed } };
  // Admins waiting on a job see why it hasn't started: the worker's last heartbeat (owner report 2026-12-16).
  if (user.role === "ADMIN" && item?.status === "QUEUED") {
    const w = await getWorkerStatus().catch(() => ({ state: "unknown", ageMs: null }));
    out.worker = { state: w.state, ageMs: w.ageMs };
  }
  return out;
}

/**
 * DELETE /api/mall/samples?track= → the same as GET: stops the job in the works (queued or running) and keeps the
 * saved people, so the user can start again (owner report 2026-12-16: a job the worker never picked up left the page
 * stuck). A running job's late result is dropped (it only writes a set that is still "generating").
 * @param {{id:string, role:string}} user
 * @param {"me"|"ai"} [track]
 */
export async function cancelAvatarJob(user, track = "me") {
  await assertTrack(user, track);
  await withUserWorkLock(user.id, async (tx) => {
    const item = await activeItem(user.id, track, tx);
    await tx.skillAvatarSet.updateMany({ where: { userId: user.id, track, status: "generating" }, data: { status: "ready", job: null, errorCode: null } });
    return item;
  }).then((item) => (item ? cancel(item.id, user.id) : null));
  return getAvatarSet(user, track);
}

/**
 * Asks made today (schedule-zone day, both collections), counted as work items, not AI calls: one ask makes up to
 * 3 calls in parallel (2026-12-18). An ask cancelled before the worker started it doesn't count.
 * @returns {Promise<number>}
 */
export async function avatarSetsToday(userId) {
  return prisma.workItem.count({ where: { type: AVATARS_WORK_TYPE, requestedById: userId, createdAt: { gte: startOfLocalDay() }, NOT: { status: "CANCELLED", attempts: 0 } } });
}

/**
 * POST /api/mall/samples {track?, mode?, goal?, work?, personId?} → 202 {set}: starts writing (the saved people stay
 * until it's done). A second POST while one is in the works returns that one. With no people yet, "more_people"
 * makes a new set. Each collection ("me", "ai") is saved and written separately.
 * @param {{id:string, role:string, aiDailyBudgetCents:number|null}} user
 * @param {{track?:string, mode:string, goal:string|null, work?:string|null, personId:string|null}} input
 * @throws {FeatureError} 403/503 story AI errors; 403 ai_track_unavailable; 429 avatars_daily_limit; 404 the person
 *   is gone; 409 avatars_full; WorkError too_many_active_work
 */
export async function startAvatarSet(user, { track = "me", mode = "new", goal = null, work = null, personId = null, storyId = null, count = 2, describe = null }) {
  assertStoryAi(user);
  await assertTrack(user, track, goal);
  if (limitsApply(user) && (await avatarSetsToday(user.id)) >= AVATARS_DAILY_LIMIT) {
    throw new FeatureError(429, "avatars_daily_limit", undefined, { retryAfter: secondsUntilLocalMidnight() });
  }
  const row = await withUserWorkLock(user.id, async (tx) => {
    const existing = await tx.skillAvatarSet.findUnique({ where: setKey(user.id, track) });
    if (existing?.status === "generating" && (await activeItem(user.id, track, tx))) return existing; // already on its way
    const people = normalizePeople(existing?.avatars);
    const ask = people.length ? mode : mode === "new" || mode === "more_people" ? "new" : null;
    if (!ask) throw new FeatureError(404, "not_found", "Make sample stories first.");
    if (ask === "more_people" && people.length >= AVATAR_TOTALS.people) throw new FeatureError(409, "avatars_full");
    if (ask === "more_stories" || ask === "redo_person" || ask === "redo_story") {
      const person = people.find((p) => p.id === personId);
      if (!person) throw new FeatureError(404, "not_found", "This person isn't in your sample stories any more.");
      if (ask === "more_stories" && person.stories.length >= AVATAR_TOTALS.storiesPerPerson) throw new FeatureError(409, "avatars_full");
      if (ask === "redo_story" && !person.stories.some((st) => st.id === storyId)) throw new FeatureError(404, "not_found", "This story isn't there any more.");
    }
    const job = {
      mode: ask,
      ...(ask === "new" || ask === "more_people" ? {} : { personId }),
      ...(ask === "redo_story" ? { storyId } : {}),
      ...(ask === "more_people" ? { count, ...(describe ? { describe } : {}) } : {}),
    };
    const data = { status: "generating", errorCode: null, job, ...(ask === "new" ? { goal, work: user.role === "ADMIN" ? work : null } : {}) };
    const saved = await tx.skillAvatarSet.upsert({ where: setKey(user.id, track), create: { userId: user.id, track, ...data }, update: data });
    await enqueue(AVATARS_WORK_TYPE, { userId: user.id, track }, { tx, requestedById: user.id, dedupeKey: dedupeKey(user.id, track) });
    return saved;
  });
  return { set: setView(row, row.status, await activeItem(user.id, track)) };
}

// Per call. New people are one call each (in parallel), so a person's 5 stories get the whole budget instead of
// sharing 12k tokens with two others (owner report 2026-12-18: sets sometimes failing or cut short).
const TOKENS = { person: 8_000, more_stories: 6_000, redo_person: 8_000, redo_story: 3_000 };
/** First letters given to the parallel people so their names don't repeat (they can't see each other). */
const INITIALS = ["M", "T", "P", "K", "A", "L", "D", "S", "R", "J", "N", "E"];

/** A worker failure as a code the page has words for: AI codes as they are, anything else avatars_failed. */
export function avatarFailureCode(err) {
  const mapped = aiFailure(err);
  const code = typeof mapped?.code === "string" ? mapped.code : null;
  return code && AVATAR_FAILURE_CODES.has(code) ? code : "avatars_failed";
}
const AVATAR_FAILURE_CODES = new Set([
  "ai_busy", "ai_budget_reached", "ai_refused", "invalid_output", "ai_unavailable", "ai_story_unavailable",
  "ai_not_configured", "ai_track_unavailable", "avatars_full", "avatars_person_gone", "avatars_story_gone",
]);

/**
 * The worker's half (`mall.avatars {userId, track}`): does the saved ask (`job`) and marks the set ready, or marks it
 * failed with the error's code. Never throws for an AI failure (one attempt only: a retry would charge twice).
 * @param {{userId:string, track?:string}} payload
 * @param {{signal?:AbortSignal, deadlineAt?:number}} [ctx]
 * @returns {Promise<{status:string|null, mode?:string, added:number}>}
 */
export async function runAvatarGeneration({ userId, track: rawTrack = "me" }, { signal, deadlineAt } = {}) {
  const track = parseTrack(rawTrack) ?? "me";
  const set = await prisma.skillAvatarSet.findUnique({ where: setKey(userId, track) });
  if (set?.status !== "generating") return { status: set?.status ?? null, added: 0 };
  const mode = AVATAR_MODES.includes(set.job?.mode) ? set.job.mode : "new";
  let people = normalizePeople(set.avatars);
  let added = 0;
  let errorCode = null;
  try {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return { status: null, added: 0 };
    assertStoryAi(user);
    await assertTrack(user, track);
    const person = set.job?.personId ? people.find((p) => p.id === set.job.personId) : null;
    if (mode !== "new" && mode !== "more_people" && !person) throw new FeatureError(404, "avatars_person_gone", "This person isn't in your sample stories any more.");
    const oldStory = mode === "redo_story" ? person.stories.find((st) => st.id === set.job?.storyId) : null;
    if (mode === "redo_story" && !oldStory) throw new FeatureError(404, "avatars_story_gone", "This story isn't there any more.");
    const [profile, prefs, stories] = await Promise.all([
      prisma.profile.findUnique({ where: { userId }, select: { titles: true, skills: true, seniorities: true, roleFamilies: true } }),
      prisma.feedPreference.findUnique({ where: { userId }, select: { techStack: true, level: true, roles: true, industries: true } }),
      prisma.story.findMany({ where: { userId }, orderBy: { updatedAt: "desc" }, take: 300, select: { title: true, tags: true } }),
    ]);
    const started = new Set(stories.flatMap((s) => s.tags)); // the prompt itself gets the newest 40 titles
    const gaps = STORY_TAG_KEYS.filter((k) => !started.has(k));
    const base = { mode, track, describe: set.job?.describe ?? null, profile, prefs, goal: set.goal, work: user.role === "ADMIN" ? set.work : null, stories, gaps, people };
    // Up to 3 calls at once for this job (one per new person); waits its turn when the user's other AI work is busy.
    const call = (prompt, maxTokens, outputSchema) => runTextWhenFree({
      tier: "strong", feature: AVATARS_AI_FEATURE, userId, ...buildAvatarsPrompt(prompt),
      maxTokens, effort: "medium", outputSchema, inFlightLimit: 3,
      deadlineAt: Number.isFinite(deadlineAt) ? deadlineAt : Date.now() + 290_000, signal,
    });
    if (mode === "new" || mode === "more_people") {
      const room = Math.max(0, AVATAR_TOTALS.people - (mode === "new" ? 0 : people.length));
      const want = Math.min(room, mode === "new" ? 3 : set.job?.count === 1 ? 1 : 2);
      if (want === 0) throw new FeatureError(409, "avatars_full", "You already have the most sample people.");
      const used = new Set(people.map((p) => p.name?.[0]));
      const initials = [...INITIALS.filter((c) => !used.has(c)), ...INITIALS].slice(0, want);
      const settled = await Promise.allSettled(initials.map((initial, index) =>
        call({ ...base, person: null, replace: null, slot: { index, of: want, initial } }, TOKENS.person, skillAvatarsSchema)));
      const fresh = settled.flatMap((r) => (r.status === "fulfilled" ? r.value.json.avatars.slice(0, 1) : [])).map(newPerson);
      const failures = settled.filter((r) => r.status === "rejected").map((r) => r.reason);
      // Keep whoever came out; fail only when nobody did (with the first failure's reason).
      if (!fresh.length) throw failures[0] ?? new FeatureError(502, "avatars_failed", "No sample people came back.");
      if (failures.length) logger.warn("mall", "Some sample people failed", { failed: failures.length, kept: fresh.length, code: avatarFailureCode(failures[0]), mode, track });
      added = fresh.length;
      people = mode === "new" ? fresh : [...people, ...fresh];
    } else {
      const res = await call(
        { ...base, person: mode === "redo_person" ? null : person, replace: mode === "redo_person" ? person : oldStory },
        TOKENS[mode], mode === "redo_person" ? skillAvatarsSchema : skillAvatarStoriesSchema,
      );
      if (!(mode === "redo_person" ? res.json.avatars : res.json.stories).length) throw new FeatureError(502, "avatars_failed", "Nothing came back.");
      if (mode === "redo_story") {
        const [fresh] = withIds(res.json.stories.slice(0, 1));
        added = 1;
        people = people.map((p) => (p.id === person.id ? { ...p, stories: p.stories.map((st) => (st.id === oldStory.id ? fresh : st)) } : p));
      } else if (mode === "redo_person") {
        const fresh = newPerson(res.json.avatars[0]);
        added = 1;
        people = people.map((p) => (p.id === person.id ? fresh : p));
      } else if (mode === "more_stories") {
        const room = AVATAR_TOTALS.storiesPerPerson - person.stories.length;
        const more = withIds(res.json.stories.slice(0, Math.max(0, room)));
        added = more.length;
        people = people.map((p) => (p.id === person.id ? { ...p, stories: [...p.stories, ...more] } : p));
      }
    }
  } catch (err) {
    errorCode = avatarFailureCode(err);
    // Fixed message; kind and code only (no prompt or output text).
    logger.warn("mall", "Sample stories failed", { kind: err?.kind ?? err?.name, code: errorCode, mode, track });
  }
  const data = errorCode
    ? { status: "failed", errorCode, job: { mode, personId: set.job?.personId ?? null, storyId: set.job?.storyId ?? null, failed: true } }
    : { avatars: people, status: "ready", errorCode: null, job: null, ...(mode === "new" ? { createdAt: new Date() } : {}) };
  // Only the ask this item started: a newer POST can't be overwritten by an older item.
  await prisma.skillAvatarSet.updateMany({ where: { userId, track, status: "generating" }, data });
  return { status: data.status, mode, track, added };
}

/**
 * Body of PATCH /api/mall/samples: `{track?, personId, storyId?, rating?: 1|0|-1, remove?: true}`: exactly one of
 * rating or remove.
 * @param {unknown} body
 */
export function validateAvatarEdit(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const track = parseTrack(b.track);
  if (!track) return { ok: false, field: "track", message: "Choose which sample stories: people like you, or AI engineering." };
  if (!isId(b.personId)) return { ok: false, field: "personId", message: "Choose a person first." };
  if (b.storyId != null && !isId(b.storyId)) return { ok: false, field: "storyId", message: "Choose a story first." };
  const hasRating = b.rating !== undefined;
  if (hasRating === (b.remove === true)) return { ok: false, field: "rating", message: "Like, dislike or delete: choose one." };
  if (hasRating && ![1, 0, -1].includes(b.rating)) return { ok: false, field: "rating", message: "Like, dislike or delete: choose one." };
  return { ok: true, value: { track, personId: b.personId, storyId: b.storyId ?? null, rating: hasRating ? b.rating : null, remove: b.remove === true } };
}

/**
 * PATCH /api/mall/samples → the same as GET: like (1), "not for me" (-1) or clear (0) a person or a story, or
 * delete one (owner request 2026-12-16: "rank them, delete or regenerate"). No AI. Refused while a job is writing
 * this collection, so the job's result can't undo the edit.
 * @param {{id:string, role:string}} user
 * @param {{track:"me"|"ai", personId:string, storyId:string|null, rating:number|null, remove:boolean}} edit
 * @throws {FeatureError} 403 ai_track_unavailable; 404 gone; 409 avatars_busy
 */
export async function editAvatarSet(user, { track, personId, storyId, rating: r, remove }) {
  await assertTrack(user, track);
  await withUserWorkLock(user.id, async (tx) => {
    const row = await tx.skillAvatarSet.findUnique({ where: setKey(user.id, track) });
    if (row?.status === "generating" && (await activeItem(user.id, track, tx))) throw new FeatureError(409, "avatars_busy");
    const people = normalizePeople(row?.avatars);
    const person = people.find((p) => p.id === personId);
    if (!person) throw new FeatureError(404, "not_found", "This person isn't in your sample stories any more.");
    if (storyId && !person.stories.some((st) => st.id === storyId)) throw new FeatureError(404, "not_found", "This story isn't there any more.");
    const next = storyId
      ? people.map((p) => (p.id !== personId ? p : { ...p, stories: remove ? p.stories.filter((st) => st.id !== storyId) : p.stories.map((st) => (st.id === storyId ? { ...st, rating: r } : st)) }))
      : remove
        ? people.filter((p) => p.id !== personId)
        : people.map((p) => (p.id === personId ? { ...p, rating: r } : p));
    await tx.skillAvatarSet.update({ where: setKey(user.id, track), data: { avatars: next } });
  });
  return getAvatarSet(user, track);
}

ensureInlineRunner();
