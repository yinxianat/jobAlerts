/**
 * Job tracking (plan §12, Brief v1 change 41; ENG-15). Every status change writes a
 * JobStatusEvent; the user may back-date it. NEW → SEEN happens only through PATCH (the client
 * sends it when a NEW job opens) or Mark all seen; GET never changes state. Moving backwards is
 * allowed, but nobody sets NEW by hand. Every query filters by the caller (Leeway rule 8).
 */
import prisma from "../db.js";
import { FeatureError } from "../catalog/error-codes.js";
import { JOB_TABS, MATCH_STRONG_MIN, STALE_STATUSES, USER_SETTABLE_STATUSES, matchBand } from "../catalog/index.js";
import { NOTE_MAX } from "../limits.js";
import { postingView } from "../companies/service.js";

const DAY = 86_400_000;
const PAGE_SIZE = 50;
const BACKDATE_MAX_DAYS = 365 * 2;
const DEFAULT_STALE_DAYS = 14;

/**
 * The API shape of a match (R2-8, R2-10 add `band`, `appliedAt` and `stale`, computed on read).
 * @param {object} m JobMatch with posting.source.company, and `events` (at least the APPLIED ones)
 * @param {{displayName?:string|null, staleDays?:number, now?:Date}} [ctx]
 * @returns {object}
 */
export function matchView(m, { displayName, staleDays = DEFAULT_STALE_DAYS, now = new Date() } = {}) {
  const c = m.posting.source.company;
  const applied = (m.events ?? []).filter((e) => e.to === "APPLIED").map((e) => new Date(e.at).getTime());
  const days = Number.isInteger(staleDays) ? staleDays : DEFAULT_STALE_DAYS;
  const stale = STALE_STATUSES.includes(m.status) && now.getTime() - new Date(m.statusAt).getTime() > days * DAY;
  return {
    id: m.id, score: m.score, band: matchBand(m.score), reasons: m.reasons, method: m.method, aiReasons: m.method === "AI" ? (m.aiReasons ?? null) : null, status: m.status, statusAt: m.statusAt, notes: m.notes,
    appliedAt: applied.length ? new Date(Math.max(...applied)).toISOString() : null,
    stale,
    hidden: m.hidden, hiddenByUser: m.hiddenByUser,
    posting: postingView(m.posting),
    company: { id: c.id, name: displayName || c.name, sector: c.sector, pension: c.pension },
  };
}

const MATCH_INCLUDE = {
  posting: { include: { source: { include: { company: true } } } },
  events: { where: { to: "APPLIED" }, select: { to: true, at: true } },
};

async function displayNames(userId, companyIds) {
  const rows = await prisma.watchedCompany.findMany({ where: { userId, companyId: { in: [...new Set(companyIds)] } }, select: { companyId: true, displayName: true } });
  return new Map(rows.map((r) => [r.companyId, r.displayName]));
}

/**
 * Validate a PATCH body for a job.
 * @param {object} body
 * @returns {{ok:true, changes:{status?:string, at?:Date, note?:string|null, notes?:string|null}}|{ok:false, field:string, message:string}}
 */
export function validateJobPatch(body) {
  const b = body ?? {};
  const changes = {};
  if (b.status !== undefined) {
    if (!USER_SETTABLE_STATUSES.includes(b.status)) return { ok: false, field: "status", message: "Choose a status from the list." };
    changes.status = b.status;
  }
  if (b.at !== undefined && b.at !== null) {
    const at = typeof b.at === "string" ? new Date(b.at) : null;
    const t = at?.getTime();
    if (!Number.isFinite(t) || t > Date.now() + DAY || t < Date.now() - BACKDATE_MAX_DAYS * DAY) {
      return { ok: false, field: "at", message: "Pick a date in the last two years, not in the future." };
    }
    if (!changes.status) return { ok: false, field: "at", message: "Choose the status this date is for." };
    changes.at = at;
  }
  for (const k of ["note", "notes"]) {
    if (b[k] === undefined) continue;
    if (b[k] === null || b[k] === "") changes[k] = null;
    else if (typeof b[k] !== "string" || b[k].includes("\u0000") || b[k].length > NOTE_MAX) return { ok: false, field: k, message: `Keep notes under ${NOTE_MAX} characters.` };
    else changes[k] = b[k].replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim() || null;
  }
  if (changes.note !== undefined && !changes.status) return { ok: false, field: "note", message: "A status note needs a status change." };
  if (Object.keys(changes).length === 0) return { ok: false, field: "status", message: "Send a status or notes to change." };
  return { ok: true, changes };
}

/**
 * GET /api/jobs/:id.
 * @param {string} userId
 * @param {string} matchId
 * @param {{staleDays?:number}} [options] the caller's stale setting
 * @returns {Promise<{job:object, events:object[]}>}
 */
export async function getJob(userId, matchId, { staleDays } = {}) {
  const m = typeof matchId === "string" ? await prisma.jobMatch.findFirst({ where: { id: matchId, userId }, include: { ...MATCH_INCLUDE, events: { orderBy: { at: "desc" } } } }) : null;
  if (!m) throw new FeatureError(404, "not_found", "We couldn't find that job in your list.");
  const names = await displayNames(userId, [m.posting.source.companyId]);
  const job = matchView(m, { displayName: names.get(m.posting.source.companyId), staleDays });
  job.posting.descriptionText = m.posting.descriptionText;
  return { job, events: m.events.map((e) => ({ id: e.id, from: e.from, to: e.to, note: e.note, at: e.at })) };
}

/**
 * PATCH /api/jobs/:id. A change to NEW or SEEN is an undo (R2-9) and writes an event like any other.
 * @param {string} userId
 * @param {string} matchId
 * @param {{status?:string, at?:Date, note?:string|null, notes?:string|null}} changes validated
 * @param {{staleDays?:number}} [options]
 * @returns {Promise<{job:object}>}
 */
export async function updateJob(userId, matchId, changes, { staleDays } = {}) {
  await prisma.$transaction(async (tx) => {
    const m = typeof matchId === "string" ? await tx.jobMatch.findFirst({ where: { id: matchId, userId }, select: { id: true, status: true } }) : null;
    if (!m) throw new FeatureError(404, "not_found", "We couldn't find that job in your list.");
    const data = {};
    if (changes.notes !== undefined) data.notes = changes.notes;
    if (changes.status && changes.status !== m.status) {
      const at = changes.at ?? new Date();
      data.status = changes.status;
      data.statusAt = at;
      await tx.jobStatusEvent.create({ data: { matchId: m.id, from: m.status, to: changes.status, note: changes.note ?? null, at } });
    }
    if (Object.keys(data).length) await tx.jobMatch.updateMany({ where: { id: m.id, userId }, data });
  });
  return { job: (await getJob(userId, matchId, { staleDays })).job };
}

/**
 * POST /api/today/mark-seen: NEW → SEEN for the given matches (or all of the caller's NEW).
 * @param {string} userId
 * @param {string[]|undefined} matchIds
 * @returns {Promise<{updated:number}>}
 */
export async function markSeen(userId, matchIds) {
  return prisma.$transaction(async (tx) => {
    const where = { userId, status: "NEW", ...(matchIds ? { id: { in: matchIds } } : {}) };
    const rows = await tx.jobMatch.findMany({ where, select: { id: true } });
    if (rows.length === 0) return { updated: 0 };
    const now = new Date();
    await tx.jobMatch.updateMany({ where: { ...where, id: { in: rows.map((r) => r.id) } }, data: { status: "SEEN", statusAt: now } });
    await tx.jobStatusEvent.createMany({ data: rows.map((r) => ({ matchId: r.id, from: "NEW", to: "SEEN", at: now })) });
    return { updated: rows.length };
  });
}

function tabWhere(tab) {
  switch (tab) {
    case "new":
      return { status: { in: ["NEW", "SEEN"] }, posting: { closedAt: null } };
    case "saved":
      return { status: "SAVED" };
    case "applied":
      return { status: "APPLIED" };
    case "interviewing":
      return { status: "INTERVIEWING" };
    case "offer":
      return { status: "OFFER" };
    case "archive":
      return { OR: [{ status: { in: ["REJECTED", "DISMISSED"] } }, { status: { in: ["NEW", "SEEN"] }, posting: { closedAt: { not: null } } }] };
    default:
      return {};
  }
}

const SORTS = {
  newest: [{ posting: { firstSeenAt: "desc" } }, { id: "asc" }],
  score: [{ score: "desc" }, { id: "asc" }],
  company: [{ posting: { source: { company: { name: "asc" } } } }, { score: "desc" }, { id: "asc" }],
  updated: [{ statusAt: "desc" }, { id: "asc" }],
};
/** Sort names accepted by GET /api/jobs. */
export const JOB_SORTS = Object.freeze(Object.keys(SORTS));

/**
 * GET /api/jobs: one tab of the caller's matches plus counts per tab. Hidden matches (low score,
 * hard filter, "Hide these for me") are left out of New and auto-archived rows unless `hidden`.
 * @param {string} userId
 * @param {{tab?:string, company?:string, sector?:string, pension?:string, workplace?:string, family?:string,
 *   posted?:number, sort?:string, hidden?:boolean, cursor?:number, staleDays?:number}} q validated.
 *   Default sort: `new` → strong before possible, each newest first (R2-8); other tabs → `updated`
 *   (statusAt desc, R2-10). In `new`, strong also comes first under `sort=newest`.
 * @returns {Promise<{jobs:object[], counts:Record<string, number>, nextCursor:string|null}>}
 */
export async function listJobs(userId, q = {}) {
  const tab = JOB_TABS.includes(q.tab) ? q.tab : "new";
  const visible = q.hidden ? {} : { hidden: false, hiddenByUser: false };
  // A user-set status (Saved, Applied…) always shows; visibility filters only touch system rows.
  const visibleFor = (t) => (t === "new" ? visible : t === "archive" ? { OR: [{ status: { in: ["REJECTED", "DISMISSED"] } }, visible] } : {});
  const postingFilter = {
    ...(q.workplace ? { workplace: q.workplace } : {}),
    ...(q.family ? { roleFamily: q.family } : {}),
    ...(q.posted ? { firstSeenAt: { gte: new Date(Date.now() - q.posted * DAY) } } : {}),
    ...(q.company || q.sector || q.pension
      ? { source: { ...(q.company ? { companyId: q.company } : {}), ...(q.sector || q.pension ? { company: { ...(q.sector ? { sector: q.sector } : {}), ...(q.pension ? { pension: q.pension } : {}) } } : {}) } }
      : {}),
  };
  const build = (t) => {
    const w = tabWhere(t);
    return { AND: [{ userId }, w, visibleFor(t), Object.keys(postingFilter).length ? { posting: postingFilter } : {}] };
  };
  const offset = Number.isInteger(q.cursor) && q.cursor > 0 ? q.cursor : 0;
  const sort = SORTS[q.sort] ? q.sort : tab === "new" ? "newest" : "updated";
  let rows;
  if (tab === "new" && sort === "newest") {
    // Two segments, strong then possible, paged as one list.
    const strongWhere = { AND: [build(tab), { score: { gte: MATCH_STRONG_MIN } }] };
    const possibleWhere = { AND: [build(tab), { score: { lt: MATCH_STRONG_MIN } }] };
    const strongCount = await prisma.jobMatch.count({ where: strongWhere });
    const strong = offset < strongCount
      ? await prisma.jobMatch.findMany({ where: strongWhere, include: MATCH_INCLUDE, orderBy: SORTS.newest, skip: offset, take: PAGE_SIZE + 1 })
      : [];
    const need = PAGE_SIZE + 1 - strong.length;
    const possible = need > 0
      ? await prisma.jobMatch.findMany({ where: possibleWhere, include: MATCH_INCLUDE, orderBy: SORTS.newest, skip: Math.max(0, offset - strongCount), take: need })
      : [];
    rows = [...strong, ...possible];
  } else {
    rows = await prisma.jobMatch.findMany({ where: build(tab), include: MATCH_INCLUDE, orderBy: SORTS[sort], skip: offset, take: PAGE_SIZE + 1 });
  }
  const counts = {};
  for (const t of JOB_TABS) counts[t] = await prisma.jobMatch.count({ where: build(t) });
  const page = rows.slice(0, PAGE_SIZE);
  const names = await displayNames(userId, page.map((m) => m.posting.source.companyId));
  return {
    jobs: page.map((m) => matchView(m, { displayName: names.get(m.posting.source.companyId), staleDays: q.staleDays })),
    counts,
    nextCursor: rows.length > PAGE_SIZE ? String(offset + PAGE_SIZE) : null,
  };
}

export { MATCH_INCLUDE, displayNames };
