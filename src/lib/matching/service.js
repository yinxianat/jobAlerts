/**
 * Writes JobMatch rows from `scorePosting` (plan §11, Brief v1 changes 7 and 30; ENG-2, ENG-14).
 * - `matchPostings` scores postings for **every** user watching their source (fan-out).
 * - `matchCompanyForUser` scores a newly watched company's open postings for one user.
 * - `rescoreUser` re-scores a user's open postings after a profile change.
 * A new match starts NEW, except on a replacement source's baseline: a posting whose normalised
 * (title, location) equals one on the source it replaced carries the old status and notes, and is
 * at least SEEN. Existing matches keep their status; only score, reasons and hidden change.
 *
 * F6 (V1-25, ENG-P2-14): every re-score writes `ruleScore`. An AI result (aiFit/aiReasons) stays
 * applied only while the AI input hash (profile + posting objects, `matching/ai.js`) is unchanged;
 * otherwise the match is reset to its rule score with `method = RULES`. Borderline matches with no
 * AI result for the current inputs are queued as one `match.ai` item per user (dedupe
 * `ai-match:<userId>`, never linked to runs), only for users with an AI budget > 0.
 */
import prisma from "../db.js";
import { scorePosting } from "./rules.js";
import { newId } from "../sources/diff.js";
import { emptyProfile } from "./profile.js";
import { aiInputHash, applyAiJudgment, inAiScope, serializePosting, serializeProfile } from "./ai.js";
import { enqueue } from "../jobs/queue.js";
import { PRIORITY, WORK_TYPES } from "../catalog/index.js";
import { userBudgetCents } from "../ai/budget.js";

const CHUNK = 500;
const POSTING_FIELDS = {
  id: true, sourceId: true, title: true, descriptionText: true, department: true, locationText: true, locations: true, workplace: true,
  salaryMin: true, salaryMax: true, salaryPeriod: true, seniority: true, roleFamily: true,
  source: { select: { company: { select: { name: true } } } }, // the shared Company.name for the F6 posting object
};
/** match.ai items carry at most this many posting ids (a hint; the handler also finds the rest). */
const AI_HINT_MAX = 200;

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
  // SEC-P2-17: the caller's own successor links win; an admin-set shared link is the fallback.
  const mine = await prisma.sourceWatch.findMany({ where: { userId, replacedBySourceId: { in: sourceIds } }, select: { sourceId: true, replacedBySourceId: true } });
  const shared = await prisma.companySource.findMany({ where: { replacedById: { in: sourceIds } }, select: { id: true, replacedById: true } });
  const succ = new Map([...shared.map((p) => [p.id, p.replacedById]), ...mine.map((w) => [w.sourceId, w.replacedBySourceId])]);
  const predecessors = [...succ.keys()].map((id) => ({ id }));
  if (predecessors.length === 0) return new Map();
  const old = await prisma.jobMatch.findMany({
    where: { userId, posting: { sourceId: { in: predecessors.map((p) => p.id) } } },
    select: { status: true, notes: true, posting: { select: { title: true, locationText: true, sourceId: true } } },
  });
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
  const profileObj = serializeProfile(prof);
  let created = 0;
  let updated = 0;
  const pendingAi = [];
  for (let i = 0; i < postings.length; i += CHUNK) {
    const part = postings.slice(i, i + CHUNK);
    const existing = await prisma.jobMatch.findMany({
      where: { userId, postingId: { in: part.map((p) => p.id) } },
      select: { id: true, postingId: true, status: true, hiddenByUser: true, aiFit: true, aiReasons: true, aiProfileHash: true },
    });
    const byPosting = new Map(existing.map((m) => [m.postingId, m]));
    const fresh = part.filter((p) => !byPosting.has(p.id));
    const carry = fresh.length ? await carryOverFor(userId, fresh) : new Map();
    const inserts = [];
    const updates = [];
    for (const p of part) {
      const s = scorePosting(p, prof);
      const inputHash = aiInputHash(profileObj, serializePosting(p, p.source?.company?.name ?? null));
      const row = byPosting.get(p.id);
      if (row) {
        // The AI result stands only for the exact inputs it judged (ENG-P2-14); otherwise reset.
        const aiValid = row.aiProfileHash !== null && row.aiProfileHash === inputHash;
        const eff = aiValid ? applyAiJudgment({ ruleScore: s.score, ruleHidden: s.hidden }, { fit: row.aiFit, aiReasons: row.aiReasons }) : { score: s.score, hidden: s.hidden, method: "RULES" };
        updates.push({
          id: row.id, score: eff.score, reasons: s.reasons, hidden: eff.hidden, profileHash: prof.profileHash ?? "", ruleScore: s.score, method: eff.method,
          aiFit: aiValid ? row.aiFit : null, aiReasons: aiValid ? row.aiReasons : null, aiProfileHash: aiValid ? row.aiProfileHash : null,
        });
        if (!aiValid && inAiScope({ ruleScore: s.score, ruleHidden: s.hidden, status: row.status, hiddenByUser: row.hiddenByUser })) pendingAi.push(p.id);
        continue;
      }
      const prior = carry.get(`${p.sourceId}|${normKey(p.title, p.locationText)}`);
      const status = prior ? (PROGRESSED.has(prior.status) ? prior.status : "SEEN") : "NEW";
      inserts.push({
        id: newId(),
        userId,
        postingId: p.id,
        score: s.score,
        ruleScore: s.score,
        reasons: s.reasons,
        method: "RULES",
        profileHash: prof.profileHash ?? "",
        hidden: s.hidden,
        status,
        notes: prior?.notes ?? null,
      });
      if (inAiScope({ ruleScore: s.score, ruleHidden: s.hidden, status })) pendingAi.push(p.id);
    }
    if (inserts.length) {
      const res = await prisma.jobMatch.createMany({ data: inserts, skipDuplicates: true });
      created += res.count;
    }
    if (updates.length) {
      updated += await prisma.$executeRaw`
        UPDATE "JobMatch" AS m SET "score" = d."score", "reasons" = d."reasons", "hidden" = d."hidden", "profileHash" = d."profileHash",
          "ruleScore" = d."ruleScore", "method" = d."method"::"MatchMethod", "aiFit" = d."aiFit", "aiReasons" = d."aiReasons", "aiProfileHash" = d."aiProfileHash"
        FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) AS d("id" text, "score" int, "reasons" jsonb, "hidden" boolean, "profileHash" text,
          "ruleScore" int, "method" text, "aiFit" int, "aiReasons" jsonb, "aiProfileHash" text)
        WHERE m."id" = d."id" AND m."userId" = ${userId}`;
    }
  }
  if (pendingAi.length) await enqueueMatchAi(userId, pendingAi);
  return { created, updated };
}

/**
 * Queue F6 for a user's borderline matches, only when the user has an AI budget (a $0 user gets
 * nothing, silently). Deduped per user; the running item also picks up anything else pending.
 * @param {string} userId
 * @param {string[]} postingIds
 * @returns {Promise<void>}
 */
async function enqueueMatchAi(userId, postingIds) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, aiDailyBudgetCents: true } });
  if (!user || userBudgetCents(user) <= 0) return;
  await enqueue(WORK_TYPES.MATCH_AI, { userId, postingIds: postingIds.slice(0, AI_HINT_MAX) }, { priority: PRIORITY.MATCH_AI, dedupeKey: `ai-match:${userId}` });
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
