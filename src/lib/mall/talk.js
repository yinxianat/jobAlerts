/**
 * Skill Mall "Daily talk" (owner request 2026-12-21; prompt in ../ai/prompts/daily-talk.js). The user's sample people
 * (Sample stories) have a short group chat each day about interviews: the phrases that helped and the stories that
 * landed. A room holds the user's settings (industry, product and its details, role, level, tech stack; admins may
 * add their "Your work" text) that steer what they talk about. One talk per room per day: made by the worker at
 * 06:00 (schedule time zone) for rooms opened in the last 7 days, or when the user opens the room. When the user
 * asks or comments, the people answer them and talk on (a new round).
 *
 * Owner-scoped: every read and write checks the room belongs to the user; nothing is shown to anyone else.
 * Each round is a work item (`mall.talk {userId, talkId}`) and the page polls, like Job prep.
 */
import prisma from "../db.js";
import { FeatureError } from "../catalog/error-codes.js";
import { runTextWhenFree } from "../ai/when-free.js";
import { cancel, enqueue, withUserWorkLock } from "../jobs/queue.js";
import { ensureInlineRunner } from "../jobs/inline-runner.js";
import { getWorkerStatus } from "../admin/diagnostics.js";
import { logger } from "../logger.js";
import { limitsApply } from "../auth/limit-policy.js";
import { localDate, secondsUntilLocalMidnight, startOfLocalDay } from "../time.js";
import { randomUUID } from "node:crypto";
import { ROOM_FIELDS, TALK_INPUT, TALK_SPEAKERS, buildTalkPrompt, dailyTalkSchema, topicFor, topicTitle } from "../ai/prompts/daily-talk.js";
import { aiFailure, assertStoryAi } from "../stories/polish.js";
import { cleanText } from "../stories/validate.js";
import { aiTrackAllowed, normalizePeople } from "./avatars.js";

/** AiCall feature and work type. */
export const TALK_AI_FEATURE = "mall.talk";
export const TALK_WORK_TYPE = "mall.talk";
/** Rounds the user asks for per day (admins exempt); rooms per user; days kept per room; the user's messages per talk. */
export const TALK_DAILY_LIMIT = 30;
export const TALK_MAX_ROOMS = 5;
export const TALK_KEEP_DAYS = 30;
export const TALK_MAX_YOUR_MESSAGES = 15;
/** The 06:00 run makes talks only for rooms the user opened within this many days. */
export const TALK_ACTIVE_DAYS = 7;
const DAY_MS = 86_400_000;
const TOKENS = 6_000;
const ROOM_TEXT = ["industry", "product", "details", "role", "level", "stack"];
const dedupeKey = (talkId) => `talk:${talkId}`;
const isId = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v);
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));
const newId = () => randomUUID().replaceAll("-", "").slice(0, 10);
const asArray = (v) => (Array.isArray(v) ? v : []);

/**
 * Body of POST /api/mall/talk and PATCH /api/mall/talk/[roomId]: `{name?, industry?, product?, details?, role?, level?,
 * stack?, useWork?}`. At least one of industry, product, details, role or stack.
 * @param {unknown} body
 */
export function validateRoom(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const value = {};
  for (const k of ["name", ...ROOM_TEXT]) {
    if (b[k] !== undefined && b[k] !== null && typeof b[k] !== "string") return { ok: false, field: k, message: "Type words in this box." };
    const s = typeof b[k] === "string" ? cleanText(b[k]).trim() : "";
    if (s.length > ROOM_FIELDS[k]) return { ok: false, field: k, message: `Keep this under ${ROOM_FIELDS[k].toLocaleString("en-US")} characters.` };
    value[k] = s || null;
  }
  if (!["industry", "product", "details", "role", "stack"].some((k) => value[k])) {
    return { ok: false, field: "industry", message: "Fill in at least one box, for example the industry or the product." };
  }
  value.name = value.name || [value.industry, value.product].filter(Boolean).join(" · ").slice(0, ROOM_FIELDS.name) || value.role || "My room";
  value.useWork = b.useWork === true;
  return { ok: true, value };
}

/**
 * Body of POST /api/mall/talk/[roomId]: `{mode:"today"}` makes today's talk (if it isn't there); `{mode:"reply",
 * talkId, text}` adds the user's message and starts a new round; `{mode:"retry", talkId}` tries a failed round again.
 * @param {unknown} body
 */
export function validateTalkAsk(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  if (b.mode === "today") return { ok: true, value: { mode: "today" } };
  if (b.mode !== "reply" && b.mode !== "retry") return { ok: false, field: "mode", message: "Choose what to do." };
  if (!isId(b.talkId)) return { ok: false, field: "talkId", message: "Open a talk first." };
  if (b.mode === "retry") return { ok: true, value: { mode: "retry", talkId: b.talkId } };
  const text = typeof b.text === "string" ? cleanText(b.text).trim() : "";
  if (!text) return { ok: false, field: "text", message: "Type or speak your question or comment first." };
  if (text.length > TALK_INPUT.message) return { ok: false, field: "text", message: `Keep your message under ${TALK_INPUT.message.toLocaleString("en-US")} characters.` };
  return { ok: true, value: { mode: "reply", talkId: b.talkId, text } };
}

function roomView(room, user) {
  const out = { id: room.id, name: room.name, createdAt: room.createdAt };
  for (const k of ROOM_TEXT) out[k] = room[k] ?? null;
  // "Your work" is admin-only (owner decision 2026-12-16): other users never see the flag.
  if (user.role === "ADMIN") out.useWork = room.useWork;
  return out;
}

async function activeItem(talkId, db = prisma) {
  return db.workItem.findFirst({ where: { type: TALK_WORK_TYPE, dedupeKey: dedupeKey(talkId), status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true, status: true, createdAt: true } });
}

function talkView(row, status = row.status, item = null) {
  const generating = status === "generating";
  const job = row.job && typeof row.job === "object" ? row.job : null;
  return {
    id: row.id,
    localDate: row.localDate,
    topic: row.topic,
    speakers: asArray(row.speakers).map(({ id, name, role, level, look, guest }) => ({ id, name, role, level, look, guest: Boolean(guest) })),
    messages: asArray(row.messages),
    status,
    job: generating ? { mode: job?.mode ?? "start" } : null,
    phase: generating && item ? (item.status === "RUNNING" ? "running" : "queued") : null,
    waitedMs: generating && item ? Math.max(0, Date.now() - new Date(item.createdAt).getTime()) : null,
    errorCode: status === "failed" ? row.errorCode ?? "talk_failed" : null,
    failed: status === "failed" ? { mode: job?.mode ?? "start" } : null,
  };
}

async function ownRoom(user, id, db = prisma) {
  const room = isId(id) ? await db.talkRoom.findFirst({ where: { id, userId: user.id } }) : null;
  if (!room) throw new FeatureError(404, "talk_room_not_found");
  return room;
}

async function ownTalk(user, room, talkId, db = prisma) {
  const talk = isId(talkId) ? await db.talk.findFirst({ where: { id: talkId, roomId: room.id, userId: user.id } }) : null;
  if (!talk) throw new FeatureError(404, "talk_not_found");
  return talk;
}

/** A "generating" talk whose work item is gone (worker crash or timeout) reads as failed. */
async function liveStatus(talk, db = prisma) {
  if (talk.status !== "generating") return { status: talk.status, item: null };
  const item = await activeItem(talk.id, db);
  return { status: item ? "generating" : "failed", item };
}

/**
 * GET /api/mall/talk → {rooms:[{…room, today:{status, messages}|null, lastDate}], max, today, peopleCount, canUseWork}.
 */
export async function listRooms(user) {
  const today = localDate();
  const rooms = await prisma.talkRoom.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" }, take: TALK_MAX_ROOMS });
  const talks = rooms.length ? await prisma.talk.findMany({ where: { roomId: { in: rooms.map((r) => r.id) } }, orderBy: { localDate: "desc" }, select: { roomId: true, localDate: true, topic: true, status: true, messages: true } }) : [];
  const sets = await prisma.skillAvatarSet.findMany({ where: { userId: user.id }, select: { avatars: true, work: true, track: true } });
  return {
    rooms: rooms.map((r) => {
      const mine = talks.filter((t) => t.roomId === r.id);
      const t = mine.find((x) => x.localDate === today) ?? null;
      return { ...roomView(r, user), today: t ? { topic: t.topic, status: t.status, messages: asArray(t.messages).length } : null, lastDate: mine[0]?.localDate ?? null, days: mine.length };
    }),
    max: TALK_MAX_ROOMS,
    today,
    peopleCount: sets.reduce((n, s) => n + normalizePeople(s.avatars).filter((p) => p.rating !== -1).length, 0),
    ...(user.role === "ADMIN" ? { canUseWork: true, hasWork: sets.some((s) => s.work) } : {}),
  };
}

/** POST /api/mall/talk → 201 {room}. @throws {FeatureError} 409 talk_rooms_full */
export async function createRoom(user, value) {
  const room = await withUserWorkLock(user.id, async (tx) => {
    if ((await tx.talkRoom.count({ where: { userId: user.id } })) >= TALK_MAX_ROOMS) throw new FeatureError(409, "talk_rooms_full");
    return tx.talkRoom.create({ data: { userId: user.id, ...value, useWork: user.role === "ADMIN" && value.useWork } });
  });
  return { room: roomView(room, user) };
}

/** PATCH /api/mall/talk/[roomId] → {room}. New settings steer the next round and the next days. */
export async function updateRoom(user, id, value) {
  const room = await ownRoom(user, id);
  const saved = await prisma.talkRoom.update({ where: { id: room.id }, data: { ...value, useWork: user.role === "ADMIN" && value.useWork } });
  return { room: roomView(saved, user) };
}

/** DELETE /api/mall/talk/[roomId] → {deleted:true}: the room, its talks, and any round in the works. */
export async function deleteRoom(user, id) {
  const room = await ownRoom(user, id);
  const talks = await prisma.talk.findMany({ where: { roomId: room.id }, select: { id: true } });
  const items = talks.length ? await prisma.workItem.findMany({ where: { type: TALK_WORK_TYPE, dedupeKey: { in: talks.map((t) => dedupeKey(t.id)) }, status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true } }) : [];
  await prisma.talkRoom.delete({ where: { id: room.id } });
  for (const it of items) await cancel(it.id, user.id).catch(() => {});
  return { deleted: true };
}

/**
 * GET /api/mall/talk/[roomId]?date=YYYY-MM-DD → {room, talk|null, days:[{localDate, topic}], today, worker?}. Without
 * a date, today's talk. Opening a room keeps it in the 06:00 run.
 */
export async function getRoom(user, id, date = null) {
  const room = await ownRoom(user, id);
  const today = localDate();
  const day = isDate(date) ? date : today;
  await prisma.talkRoom.update({ where: { id: room.id }, data: { lastOpenedAt: new Date() } });
  const [row, days] = await Promise.all([
    prisma.talk.findUnique({ where: { roomId_localDate: { roomId: room.id, localDate: day } } }),
    prisma.talk.findMany({ where: { roomId: room.id }, orderBy: { localDate: "desc" }, take: TALK_KEEP_DAYS + 1, select: { localDate: true, topic: true } }),
  ]);
  const out = { room: roomView(room, user), talk: null, days, today };
  if (row) {
    const { status, item } = await liveStatus(row);
    out.talk = talkView(row, status, item);
    if (user.role === "ADMIN" && item?.status === "QUEUED") {
      const w = await getWorkerStatus().catch(() => ({ state: "unknown", ageMs: null }));
      out.worker = { state: w.state, ageMs: w.ageMs };
    }
  }
  return out;
}

/** Rounds the user asked for today (the 06:00 run's talks don't count; one cancelled before it started doesn't). */
export async function talkAsksToday(userId) {
  return prisma.workItem.count({ where: { type: TALK_WORK_TYPE, requestedById: userId, scheduled: false, createdAt: { gte: startOfLocalDay() }, NOT: { status: "CANCELLED", attempts: 0 } } });
}

async function checkDailyLimit(user) {
  if (limitsApply(user) && (await talkAsksToday(user.id)) >= TALK_DAILY_LIMIT) {
    throw new FeatureError(429, "talk_daily_limit", undefined, { retryAfter: secondsUntilLocalMidnight() });
  }
}

/** Keep the last TALK_KEEP_DAYS days of a room. */
async function pruneOld(db, roomId, today) {
  const cutoff = localDate(new Date(Date.parse(`${today}T12:00:00Z`) - TALK_KEEP_DAYS * DAY_MS));
  await db.talk.deleteMany({ where: { roomId, localDate: { lt: cutoff } } });
}

/** Create a day's talk row and its work item, inside `tx` (the caller holds the user's work lock, or is the scheduler). */
async function createTalk(tx, room, day, { scheduled }) {
  const talk = await tx.talk.create({ data: { roomId: room.id, userId: room.userId, localDate: day, topic: topicTitle(topicFor(day, room.id), room), status: "generating", job: { mode: "start" } } });
  await pruneOld(tx, room.id, day);
  const { id } = await enqueue(TALK_WORK_TYPE, { userId: room.userId, talkId: talk.id }, { tx, requestedById: room.userId, dedupeKey: dedupeKey(talk.id), scheduled, userInitiated: !scheduled });
  return tx.talk.update({ where: { id: talk.id }, data: { job: { mode: "start", itemId: id } } });
}

/**
 * POST /api/mall/talk/[roomId] → 202 {talk}.
 * - today: makes today's talk if it isn't there (returns it if it is).
 * - reply: adds the user's message and starts a round where the people answer them and talk on.
 * - retry: does a failed round again.
 * @throws {FeatureError} story AI errors; 404 talk_room_not_found / talk_not_found; 409 talk_busy / talk_full;
 *   429 talk_daily_limit; WorkError too_many_active_work
 */
export async function askTalk(user, roomId, ask) {
  assertStoryAi(user);
  const today = localDate();
  if (ask.mode === "today") {
    const room = await ownRoom(user, roomId);
    const existing = await prisma.talk.findUnique({ where: { roomId_localDate: { roomId: room.id, localDate: today } } });
    if (existing) return { talk: await viewOf(existing) };
    await checkDailyLimit(user);
    const row = await withUserWorkLock(user.id, async (tx) => {
      const again = await tx.talk.findUnique({ where: { roomId_localDate: { roomId: room.id, localDate: today } } });
      return again ?? createTalk(tx, room, today, { scheduled: false });
    });
    return { talk: await viewOf(row) };
  }
  await checkDailyLimit(user);
  const row = await withUserWorkLock(user.id, async (tx) => {
    const room = await ownRoom(user, roomId, tx);
    const talk = await ownTalk(user, room, ask.talkId, tx);
    const { status } = await liveStatus(talk, tx);
    if (status === "generating") throw new FeatureError(409, "talk_busy");
    const messages = asArray(talk.messages);
    let job;
    let data;
    if (ask.mode === "reply") {
      if (messages.filter((m) => m.by === "you").length >= TALK_MAX_YOUR_MESSAGES) throw new FeatureError(409, "talk_full");
      const round = messages.reduce((n, m) => Math.max(n, m.round ?? 0), 0) + 1;
      job = { mode: "reply" };
      data = { messages: [...messages, { id: newId(), by: "you", text: ask.text, phrases: [], cards: [], kind: "question", toYou: false, round }] };
    } else {
      // Retry: a talk with no AI messages starts again; otherwise the last round (the user's message is kept).
      job = { mode: messages.some((m) => m.by !== "you") ? "reply" : "start" };
      data = {};
    }
    await tx.talk.update({ where: { id: talk.id }, data: { ...data, status: "generating", errorCode: null, job } });
    const { id: itemId } = await enqueue(TALK_WORK_TYPE, { userId: user.id, talkId: talk.id }, { tx, requestedById: user.id, dedupeKey: dedupeKey(talk.id) });
    // The talk remembers which job writes it, so a stopped job that finishes late can't overwrite this round.
    return tx.talk.update({ where: { id: talk.id }, data: { job: { ...job, itemId } } });
  });
  return { talk: await viewOf(row) };
}

async function viewOf(row) {
  const { status, item } = await liveStatus(row);
  return talkView(row, status, item);
}

/**
 * DELETE /api/mall/talk/[roomId]?talk=<talkId> → {talk}: stops the round in the works and keeps what's saved. A talk
 * stopped before anyone spoke is marked failed (talk_stopped) so the page offers to start it again.
 */
export async function cancelTalkJob(user, roomId, talkId) {
  const { item, row } = await withUserWorkLock(user.id, async (tx) => {
    const room = await ownRoom(user, roomId, tx);
    const talk = await ownTalk(user, room, talkId, tx);
    const it = await activeItem(talk.id, tx);
    const empty = !asArray(talk.messages).some((m) => m.by !== "you");
    await tx.talk.updateMany({ where: { id: talk.id, status: "generating" }, data: empty ? { status: "failed", errorCode: "talk_stopped", job: { mode: "start" } } : { status: "ready", errorCode: null, job: null } });
    return { item: it, row: await tx.talk.findUnique({ where: { id: talk.id } }) };
  });
  if (item) await cancel(item.id, user.id);
  return { talk: talkView(row, row.status === "generating" ? "ready" : row.status) };
}

const words = (s) => new Set(String(s ?? "").toLowerCase().match(/[a-z0-9+#.]{3,}/g) ?? []);

/**
 * The speakers for a talk: the user's sample people (both collections they can see), skipping ones marked "not for
 * me", the best fits for the room first (shared words with the room settings; liked ones get a lift). The top two
 * stay; the third turns by day, so the cast changes a little. Fewer than 3 people: the AI adds guests.
 */
export async function pickSpeakers(user, room, day) {
  const sets = await prisma.skillAvatarSet.findMany({ where: { userId: user.id }, select: { track: true, avatars: true } });
  const aiOk = sets.some((s) => s.track === "ai") ? await aiTrackAllowed(user) : false;
  const roomWords = words(ROOM_TEXT.map((k) => room[k]).join(" "));
  const people = sets
    .filter((s) => s.track === "me" || (s.track === "ai" && aiOk))
    .flatMap((s) => normalizePeople(s.avatars).map((p) => ({ ...p, id: `${s.track}:${p.id}` })))
    .filter((p) => p.rating !== -1 && p.name);
  const scored = people
    .map((p, i) => {
      const mine = words([p.role, p.level, p.bio, p.goal, ...p.stories.map((s) => s.title)].join(" "));
      let score = p.rating === 1 ? 3 : 0;
      for (const w of roomWords) if (mine.has(w)) score += 1;
      return { p, score, i };
    })
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.p);
  if (scored.length <= TALK_SPEAKERS) return scored;
  const rest = scored.slice(2, 8);
  const dayN = Math.floor(Date.parse(`${day}T12:00:00Z`) / DAY_MS);
  return [scored[0], scored[1], rest[dayN % rest.length]];
}

/** Sample people by talk speaker id ("me:<id>" / "ai:<id>"), for their stories in the prompt. */
async function peopleById(userId) {
  const sets = await prisma.skillAvatarSet.findMany({ where: { userId }, select: { track: true, avatars: true } });
  return new Map(sets.flatMap((s) => normalizePeople(s.avatars).map((p) => [`${s.track}:${p.id}`, p])));
}

const TALK_FAILURE_CODES = new Set(["ai_busy", "ai_budget_reached", "ai_refused", "invalid_output", "ai_unavailable", "ai_story_unavailable", "ai_not_configured"]);
/** A worker failure as a code the page has words for: AI codes as they are, anything else talk_failed. */
export function talkFailureCode(err) {
  const mapped = aiFailure(err);
  const code = typeof mapped?.code === "string" ? mapped.code : null;
  return code && TALK_FAILURE_CODES.has(code) ? code : "talk_failed";
}

/** Match a name the AI wrote to a speaker: exact, then by first name. */
function speakerFor(name, speakers) {
  const n = String(name ?? "").trim().toLowerCase();
  if (!n) return null;
  const first = n.split(/\s+/)[0];
  return speakers.find((s) => s.name.toLowerCase() === n) ?? speakers.find((s) => s.name.toLowerCase().split(/\s+/)[0] === first) ?? null;
}

/**
 * The worker's half (`mall.talk {userId, talkId}`): writes the round and marks the talk ready, or failed with the
 * error's code. Never throws for an AI failure (one attempt only: a retry would charge twice).
 * Only the job the talk is waiting for writes it (`job.itemId`): a job that was stopped, then replaced by a new one
 * (the user stopped and started again while the old AI call was still running), finishes without writing, so it
 * can't overwrite or fail the new round (owner report 2026-12-22).
 * @param {{userId:string, talkId:string, itemId?:string|null}} payload `itemId` is the work item running this
 * @param {{signal?:AbortSignal, deadlineAt?:number}} [ctx]
 */
export async function runTalkGeneration({ userId, talkId, itemId = null }, { signal, deadlineAt } = {}) {
  const talk = await prisma.talk.findFirst({ where: { id: talkId, userId }, include: { room: true } });
  if (talk?.status !== "generating") return { status: talk?.status ?? null, added: 0 };
  const job = talk.job && typeof talk.job === "object" ? talk.job : {};
  if (itemId && job.itemId && job.itemId !== itemId) return { status: "replaced", added: 0 };
  const messages = asArray(talk.messages);
  const mode = job.mode === "reply" && messages.some((m) => m.by !== "you") ? "reply" : "start";
  let speakers = asArray(talk.speakers);
  let fresh = [];
  let topic = talk.topic;
  let errorCode = null;
  try {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return { status: null, added: 0 };
    assertStoryAi(user);
    const room = talk.room;
    const people = await peopleById(userId);
    if (!speakers.length) {
      speakers = (await pickSpeakers(user, room, talk.localDate)).map((p) => ({ id: p.id, name: p.name, role: p.role ?? "", level: p.level ?? "", bio: p.bio ?? "", look: p.look ?? null, guest: false }));
    }
    let work = null;
    if (room.useWork && user.role === "ADMIN") {
      const withWork = await prisma.skillAvatarSet.findMany({ where: { userId, work: { not: null } }, select: { work: true, track: true } });
      work = (withWork.find((s) => s.track === "me") ?? withWork[0])?.work ?? null;
    }
    const nameOf = new Map(speakers.map((s) => [s.id, s.name]));
    const history = messages.map((m) => ({ name: m.by === "you" ? "You" : nameOf.get(m.by) ?? "Someone", text: m.text }));
    const t = topicFor(talk.localDate, room.id);
    const prompt = buildTalkPrompt({
      mode,
      room,
      work,
      topic: { title: talk.topic || topicTitle(t, room), ask: t.ask.replace("{industry}", room.industry || "your field") },
      speakers: speakers.map((s) => ({ ...s, stories: (people.get(s.id)?.stories ?? []).filter((st) => st.rating !== -1) })),
      history,
    });
    const res = await runTextWhenFree({ tier: "strong", feature: TALK_AI_FEATURE, userId, subjectId: talkId, ...prompt, maxTokens: TOKENS, effort: "medium", outputSchema: dailyTalkSchema, inFlightLimit: 2, deadlineAt: Number.isFinite(deadlineAt) ? deadlineAt : Date.now() + 170_000, signal });
    const out = res.json;
    if (mode === "start") {
      const guests = out.guests.slice(0, Math.max(0, TALK_SPEAKERS - speakers.length)).filter((g) => !speakerFor(g.name, speakers));
      speakers = [...speakers, ...guests.map((g) => ({ id: `g:${newId()}`, name: g.name, role: g.role, level: g.level, bio: g.bio, look: g.look, guest: true }))];
      if (out.topic) topic = out.topic.slice(0, 120);
    }
    const round = messages.reduce((n, m) => Math.max(n, m.round ?? 0), 0) + (mode === "start" ? 1 : 0);
    fresh = out.messages.flatMap((m) => {
      const s = speakerFor(m.speaker, speakers);
      return s ? [{ id: newId(), by: s.id, text: m.text, phrases: m.phrases, cards: m.cards, kind: m.kind, toYou: mode === "reply" && m.toYou, round: Math.max(1, round) }] : [];
    });
    if (fresh.length < 2) throw new FeatureError(502, "talk_failed");
  } catch (err) {
    errorCode = talkFailureCode(err);
    // Fixed message; kind and code only (no room text or output).
    logger.warn("mall", "Daily talk failed", { kind: err?.kind ?? err?.name, code: errorCode, mode });
  }
  const data = errorCode
    ? { status: "failed", errorCode, job: { mode, failed: true }, ...(speakers.length && !asArray(talk.speakers).length ? { speakers } : {}) }
    : { status: "ready", errorCode: null, job: null, speakers, topic, messages: [...messages, ...fresh] };
  const mine = itemId && job.itemId ? { job: { path: ["itemId"], equals: itemId } } : {};
  const { count } = await prisma.talk.updateMany({ where: { id: talkId, status: "generating", ...mine }, data });
  return { status: count ? data.status : "replaced", mode, added: count ? fresh.length : 0 };
}

/**
 * The 06:00 run (scheduler hook): today's talk for every room opened in the last TALK_ACTIVE_DAYS days whose owner can
 * use AI, made in the background so it's ready when they look. Idempotent: a room with today's talk is skipped.
 * @param {{localDate:string, now?:Date}} input
 * @returns {Promise<{created:number}>}
 */
export async function enqueueDailyTalks({ localDate: day, now = new Date() }) {
  const rooms = await prisma.talkRoom.findMany({
    where: { lastOpenedAt: { gte: new Date(now.getTime() - TALK_ACTIVE_DAYS * DAY_MS) }, talks: { none: { localDate: day } }, user: { status: "ACTIVE" } },
    include: { user: true },
  });
  let created = 0;
  for (const room of rooms) {
    try {
      assertStoryAi(room.user);
    } catch {
      continue;
    }
    try {
      await prisma.$transaction((tx) => createTalk(tx, room, day, { scheduled: true }));
      created += 1;
    } catch (err) {
      // Another scheduler made it first (unique room+day), or the room was just deleted.
      if (err?.code !== "P2002" && err?.code !== "P2003") logger.warn("mall", "Daily talk could not be queued", { code: err?.code ?? err?.name });
    }
  }
  return { created };
}

ensureInlineRunner();
