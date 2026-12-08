/**
 * Story Bank v1 service (TEAM-BRIEF SB-1..SB-5). Every query filters by the caller's userId in
 * the same query, so another user's id is a 404 (TECHNICAL §8.4). Stories are private: nothing
 * here logs story text, and nothing sends it to AI. Input arrives already validated by
 * `./validate.js`.
 */
import prisma from "../db.js";
import { Prisma } from "../../generated/prisma/client.ts";
import { FeatureError } from "../catalog/error-codes.js";
import { QUESTION_KINDS, STORY_TAG_KEYS, isStoryTag } from "../catalog/stories.js";
import { STAR_FIELDS, STORY_LIMITS, deriveTitle, storyExcerpt } from "./validate.js";

/** Stories per page in the list. */
export const STORY_PAGE_SIZE = 50;

const NOT_FOUND = "This story doesn't exist or was deleted.";
const ORDER = [{ pinned: "desc" }, { updatedAt: "desc" }, { id: "desc" }];
const LIST_SELECT = { id: true, title: true, originalText: true, tags: true, questionKinds: true, status: true, pinned: true, happenedOn: true, updatedAt: true };

/** @returns {FeatureError} the one 404 every story route uses */
function notFound() {
  return new FeatureError(404, "not_found", NOT_FOUND);
}

/**
 * Full API shape of a story (everything but `userId`).
 * @param {object} s Story row
 * @returns {object}
 */
export function storyView(s) {
  return {
    id: s.id,
    title: s.title,
    originalText: s.originalText,
    situation: s.situation,
    task: s.task,
    action: s.action,
    result: s.result,
    impact: s.impact,
    happenedOn: s.happenedOn,
    workplace: s.workplace,
    roleAtTime: s.roleAtTime,
    tags: s.tags,
    questionKinds: s.questionKinds,
    skills: s.skills,
    status: s.status,
    pinned: s.pinned,
    promptKey: s.promptKey,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

/**
 * List-card shape of a story (SB-4).
 * @param {object} s Story row with at least LIST_SELECT
 * @returns {{id:string, title:string, excerpt:string, tags:string[], questionKinds:string[], status:string, pinned:boolean, happenedOn:string|null, updatedAt:Date}}
 */
export function storyListItem(s) {
  return {
    id: s.id,
    title: s.title,
    excerpt: storyExcerpt(s.originalText),
    tags: s.tags,
    questionKinds: s.questionKinds,
    status: s.status,
    pinned: s.pinned,
    happenedOn: s.happenedOn,
    updatedAt: s.updatedAt,
  };
}

// ILIKE pattern for a literal substring.
function likePattern(q) {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Text columns `q` searches (besides skills). Fixed identifiers, never user input. */
const SEARCH_COLUMNS = ["title", "originalText", ...STAR_FIELDS, "impact", "workplace", "roleAtTime"];

// One parameterised ILIKE query: Prisma's `contains` passes % and _ through as wildcards, and it
// has no case-insensitive substring match on a text[] (skills). A user has ≤ 300 stories, so
// the matching ids are a small list.
async function searchWhere(userId, q) {
  const pattern = likePattern(q);
  const textMatch = Prisma.join(SEARCH_COLUMNS.map((c) => Prisma.sql`${Prisma.raw(`"${c}"`)} ILIKE ${pattern}`), " OR ");
  const rows = await prisma.$queryRaw`
    SELECT "id" FROM "Story"
    WHERE "userId" = ${userId}
      AND (${textMatch} OR EXISTS (SELECT 1 FROM unnest("skills") AS s WHERE s ILIKE ${pattern}))`;
  return { id: { in: rows.map((r) => r.id) } };
}

/**
 * Counts over all of the caller's stories (not just the filtered page), for the filter chips.
 * @param {string} userId
 * @returns {Promise<{total:number, byTag:Record<string, number>, byKind:Record<string, number>, draft:number, ready:number}>}
 */
export async function storyCounts(userId) {
  const rows = await prisma.story.findMany({ where: { userId }, select: { tags: true, questionKinds: true, status: true } });
  const byTag = Object.fromEntries(STORY_TAG_KEYS.map((k) => [k, 0]));
  const byKind = Object.fromEntries(QUESTION_KINDS.map((k) => [k, 0]));
  let ready = 0;
  for (const r of rows) {
    for (const t of r.tags) if (t in byTag) byTag[t] += 1;
    for (const k of r.questionKinds) if (k in byKind) byKind[k] += 1;
    if (r.status === "READY") ready += 1;
  }
  return { total: rows.length, byTag, byKind, draft: rows.length - ready, ready };
}

/**
 * GET /api/stories: the caller's stories, pinned first then most recently updated.
 * @param {string} userId
 * @param {{q?:string, tag?:string, kind?:string, status?:string, cursor?:number}} [query] already
 *   checked by the route (unknown values are dropped there); `cursor` is an offset
 * @returns {Promise<{stories:object[], counts:object, nextCursor:string|null}>}
 */
export async function listStories(userId, query = {}) {
  const and = [{ userId }];
  if (query.tag && isStoryTag(query.tag)) and.push({ tags: { has: query.tag } });
  if (query.kind && QUESTION_KINDS.includes(query.kind)) and.push({ questionKinds: { has: query.kind } });
  if (query.status === "DRAFT" || query.status === "READY") and.push({ status: query.status });
  const q = typeof query.q === "string" ? query.q.trim().slice(0, STORY_LIMITS.search) : "";
  if (q) and.push(await searchWhere(userId, q));
  const offset = Number.isInteger(query.cursor) && query.cursor > 0 ? query.cursor : 0;
  const [rows, counts] = await Promise.all([
    prisma.story.findMany({ where: { AND: and }, orderBy: ORDER, skip: offset, take: STORY_PAGE_SIZE + 1, select: LIST_SELECT }),
    storyCounts(userId),
  ]);
  const more = rows.length > STORY_PAGE_SIZE;
  return { stories: rows.slice(0, STORY_PAGE_SIZE).map(storyListItem), counts, nextCursor: more ? String(offset + STORY_PAGE_SIZE) : null };
}

/**
 * POST /api/stories (quick capture). Enforces the 300-story cap under a per-user advisory lock,
 * so two captures at once can't both slip past it.
 * @param {string} userId
 * @param {{originalText:string, title:string, tags:string[], questionKinds:string[], promptKey:string|null}} data validated
 * @returns {Promise<{story:object}>}
 * @throws {FeatureError} 409 story_limit at 300 stories
 */
export async function createStory(userId, data) {
  const story = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`story:${userId}`}))`;
    const count = await tx.story.count({ where: { userId } });
    if (count >= STORY_LIMITS.perUser) throw new FeatureError(409, "story_limit");
    return tx.story.create({ data: { userId, ...data } });
  });
  return { story: storyView(story) };
}

/**
 * GET /api/stories/:id.
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<{story:object}>}
 * @throws {FeatureError} 404 for a missing story or another user's
 */
export async function getStory(userId, id) {
  const s = typeof id === "string" ? await prisma.story.findFirst({ where: { id, userId } }) : null;
  if (!s) throw notFound();
  return { story: storyView(s) };
}

/**
 * PATCH /api/stories/:id. A cleared title (`title: null`) is derived again from the story text.
 * @param {string} userId
 * @param {string} id
 * @param {object} changes from `validateStoryPatch`
 * @returns {Promise<{story:object}>}
 * @throws {FeatureError} 404 for a missing story or another user's
 */
export async function updateStory(userId, id, changes) {
  const story = await prisma.$transaction(async (tx) => {
    const current = typeof id === "string" ? await tx.story.findFirst({ where: { id, userId }, select: { id: true, originalText: true } }) : null;
    if (!current) throw notFound();
    const data = { ...changes };
    if (data.title === null) data.title = deriveTitle(data.originalText ?? current.originalText);
    const res = await tx.story.updateMany({ where: { id: current.id, userId }, data });
    if (res.count === 0) throw notFound();
    return tx.story.findFirst({ where: { id: current.id, userId } });
  });
  if (!story) throw notFound();
  return { story: storyView(story) };
}

/**
 * DELETE /api/stories/:id.
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<{ok:true}>}
 * @throws {FeatureError} 404 for a missing story or another user's
 */
export async function deleteStory(userId, id) {
  const res = typeof id === "string" ? await prisma.story.deleteMany({ where: { id, userId } }) : { count: 0 };
  if (res.count === 0) throw notFound();
  return { ok: true };
}

/**
 * Every story of the caller, full rows, in list order (for the plain-text export).
 * @param {string} userId
 * @returns {Promise<object[]>}
 */
export async function allStoriesForExport(userId) {
  return prisma.story.findMany({ where: { userId }, orderBy: ORDER });
}
