/**
 * Writes JobMatch rows from `scorePosting` (plan §11, Brief v1 changes 7 and 30; ENG-2, ENG-14).
 * - `matchPostings` scores postings for **every** user watching their source (fan-out).
 * - `matchCompanyForUser` scores a newly watched company's open postings for one user.
 * - `rescoreUser` re-scores a user's open postings after a profile change.
 * A new match starts NEW, except on a replacement source's baseline: a posting whose normalised
 * (title, location) equals one on the source it replaced carries the old status and notes, and is
 * at least SEEN. Existing matches keep their status; only score, reasons and hidden change.
 */
import prisma from "../db.js";
import { scorePosting } from "./rules.js";
import { newId } from "../sources/diff.js";
import { emptyProfile } from "./profile.js";

const CHUNK = 500;
const POSTING_FIELDS = { id: true, sourceId: true, title: true, descriptionText: true, department: true, locationText: true, locations: true, workplace: true, salaryMin: true, salaryMax: true, salaryPeriod: true, seniority: true, roleFamily: true };

function normKey(title, location) {
  const n = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return `${n(title)}|${n(location)}`;
}

async function loadProfile(userId) {
  const p = await prisma.profile.findUnique({ where: { userId } });
  return p ?? { ...emptyProfile(), profileHash: "" };
}

const PROGRESSED = new Set(["SAVED", "APPLIED", "INTERVIEWING", "OFFER", "REJECTED", "DISMISSED"]);

/** Old matches to carry onto a replacement source's postings, by normalised (title, location). */
async function carryOverFor(userId, postings) {
  const sourceIds = [...new Set(postings.map((p) => p.sourceId))];
  const predecessors = await prisma.companySource.findMany({ where: { replacedById: { in: sourceIds } }, select: { id: true, replacedById: true } });
  if (predecessors.length === 0) return new Map();
  const old = await prisma.jobMatch.findMany({
    where: { userId, posting: { sourceId: { in: predecessors.map((p) => p.id) } } },
    select: { status: true, notes: true, posting: { select: { title: true, locationText: true, sourceId: true } } },
  });
  const succ = new Map(predecessors.map((p) => [p.id, p.replacedById]));
  const map = new Map();
  for (const m of old) map.set(`${succ.get(m.posting.sourceId)}|${normKey(m.posting.title, m.posting.locationText)}`, m);
  return map;
}

/**
 * Score postings for one user and upsert their matches.
 * @param {string} userId
 * @param {object[]} postings rows with POSTING_FIELDS
 * @param {{profile?:object}} [options]
 * @returns {Promise<{created:number, updated:number}>}
 */
export async function scoreForUser(userId, postings, { profile } = {}) {
  if (postings.length === 0) return { created: 0, updated: 0 };
  const prof = profile ?? (await loadProfile(userId));
  let created = 0;
  let updated = 0;
  for (let i = 0; i < postings.length; i += CHUNK) {
    const part = postings.slice(i, i + CHUNK);
    const existing = await prisma.jobMatch.findMany({ where: { userId, postingId: { in: part.map((p) => p.id) } }, select: { id: true, postingId: true } });
    const byPosting = new Map(existing.map((m) => [m.postingId, m.id]));
    const fresh = part.filter((p) => !byPosting.has(p.id));
    const carry = fresh.length ? await carryOverFor(userId, fresh) : new Map();
    const inserts = [];
    const updates = [];
    for (const p of part) {
      const s = scorePosting(p, prof);
      const id = byPosting.get(p.id);
      if (id) {
        updates.push({ id, score: s.score, reasons: s.reasons, hidden: s.hidden, profileHash: prof.profileHash ?? "" });
        continue;
      }
      const prior = carry.get(`${p.sourceId}|${normKey(p.title, p.locationText)}`);
      inserts.push({
        id: newId(),
        userId,
        postingId: p.id,
        score: s.score,
        reasons: s.reasons,
        method: "RULES",
        profileHash: prof.profileHash ?? "",
        hidden: s.hidden,
        status: prior ? (PROGRESSED.has(prior.status) ? prior.status : "SEEN") : "NEW",
        notes: prior?.notes ?? null,
      });
    }
    if (inserts.length) {
      const res = await prisma.jobMatch.createMany({ data: inserts, skipDuplicates: true });
      created += res.count;
    }
    if (updates.length) {
      updated += await prisma.$executeRaw`
        UPDATE "JobMatch" AS m SET "score" = d."score", "reasons" = d."reasons", "hidden" = d."hidden", "profileHash" = d."profileHash"
        FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) AS d("id" text, "score" int, "reasons" jsonb, "hidden" boolean, "profileHash" text)
        WHERE m."id" = d."id" AND m."userId" = ${userId}`;
    }
  }
  return { created, updated };
}

/**
 * Fan-out: score postings for every user who watches (and has not removed) their source.
 * @param {string[]} postingIds
 * @returns {Promise<{users:number, created:number, updated:number}>}
 */
export async function matchPostings(postingIds) {
  const postings = await prisma.jobPosting.findMany({ where: { id: { in: postingIds }, closedAt: null }, select: POSTING_FIELDS });
  if (postings.length === 0) return { users: 0, created: 0, updated: 0 };
  const watches = await prisma.sourceWatch.findMany({ where: { sourceId: { in: [...new Set(postings.map((p) => p.sourceId))] }, hidden: false }, select: { userId: true, sourceId: true } });
  const byUser = new Map();
  for (const w of watches) {
    if (!byUser.has(w.userId)) byUser.set(w.userId, new Set());
    byUser.get(w.userId).add(w.sourceId);
  }
  let created = 0;
  let updated = 0;
  for (const [userId, sources] of byUser) {
    const r = await scoreForUser(userId, postings.filter((p) => sources.has(p.sourceId)));
    created += r.created;
    updated += r.updated;
  }
  return { users: byUser.size, created, updated };
}

async function openPostingsForUser(userId, where = {}) {
  const watches = await prisma.sourceWatch.findMany({ where: { userId, hidden: false, ...where }, select: { sourceId: true } });
  if (watches.length === 0) return [];
  return prisma.jobPosting.findMany({ where: { sourceId: { in: watches.map((w) => w.sourceId) }, closedAt: null }, select: POSTING_FIELDS });
}

/**
 * Score every open posting of a company's sources the user watches (ENG-2).
 * @param {string} userId
 * @param {string} companyId
 * @returns {Promise<{postings:number, created:number, updated:number}>}
 */
export async function matchCompanyForUser(userId, companyId) {
  const postings = await openPostingsForUser(userId, { source: { companyId } });
  const r = await scoreForUser(userId, postings);
  return { postings: postings.length, ...r };
}

/**
 * Re-score all the user's open postings (after a profile change).
 * @param {string} userId
 * @returns {Promise<{postings:number, created:number, updated:number}>}
 */
export async function rescoreUser(userId) {
  const postings = await openPostingsForUser(userId);
  const r = await scoreForUser(userId, postings);
  return { postings: postings.length, ...r };
}
