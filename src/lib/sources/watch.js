/**
 * Per-user source actions (Brief v1 changes 3–5, 7; SEC-1, ENG-13, ENG-14). Shared data is never
 * changed for other users by a regular user: pause, label and remove live on the caller's
 * `SourceWatch`. A source is active while at least one SourceWatch is neither paused nor removed;
 * when the last one goes, its open postings close as SOURCE_INACTIVE ("No longer checked").
 * Every query that takes an id filters by the caller in the same query (Leeway rule 8).
 */
import prisma from "../db.js";
import { limitedOrBurst, limitsApply, limitsApplyFor } from "../auth/limit-policy.js";
import { enqueue, getForUser } from "../jobs/queue.js";
import { checkRateLimit } from "../rate-limit.js";
import { localDate } from "../time.js";
import { FeatureError } from "../catalog/error-codes.js";
import { PRIORITY, WORK_TYPES } from "../catalog/index.js";
import { createRunWithChecks, finishRunIfDone, sourceCodeFor } from "./runs.js";
import { closeForInactiveSource } from "./diff.js";
import { SOURCE_ERRORS, sourceErrorActions, sourceErrorMessage } from "./errors.js";
import { RUN_TX } from "../timeouts.js";
import { MAX_SOURCES_PER_COMPANY } from "../limits.js";
import { assertGenericWatchRoom } from "./adapters/generic.js";
import { userBudgetCents } from "../ai/budget.js";

/** Check now: 1 per 10 min per user (plan §20.1). Retry: 1 per source per 15 min per user (SEC-1). */
export const CHECK_NOW_WINDOW_MS = 10 * 60 * 1000;
export const RETRY_WINDOW_MS = 15 * 60 * 1000;

/**
 * Re-derive whether a source is checked, and act on a change (Brief v1 change 7).
 * @param {string} sourceId
 * @param {{db?:object}} [options]
 * @returns {Promise<"active"|"inactive">}
 */
export async function syncSourceActivity(sourceId, { db = prisma } = {}) {
  const active = (await db.sourceWatch.count({ where: { sourceId, paused: false, hidden: false } })) > 0;
  const source = await db.companySource.findUnique({ where: { id: sourceId }, select: { status: true } });
  if (!source) return "inactive";
  if (!active && source.status !== "INACTIVE") {
    await db.companySource.update({ where: { id: sourceId }, data: { status: "INACTIVE", statusSince: new Date() } });
    await closeForInactiveSource(sourceId, { db });
  } else if (active && source.status === "INACTIVE") {
    // Postings reopen on the next complete OK check (they reappear in the result).
    await db.companySource.update({ where: { id: sourceId }, data: { status: "PENDING", statusSince: new Date() } });
  }
  return active ? "active" : "inactive";
}

async function requireWatch(userId, sourceId) {
  const w = typeof sourceId === "string" ? await prisma.sourceWatch.findFirst({ where: { userId, sourceId, hidden: false } }) : null;
  if (!w) throw new FeatureError(404, "not_found", "That hiring page isn't in your list.");
  return w;
}

const TRANSIENT = new Set(Object.keys(SOURCE_ERRORS).filter((k) => SOURCE_ERRORS[k].status === null && SOURCE_ERRORS[k].escalateAfter));

function detailVars(source, code, companyName) {
  const vars = { company: companyName };
  if (source.lastErrorCode !== code) return vars;
  // S-2: the drop's counts are columns; the `drop:a->b` detail text is display-only.
  if (code === "suspicious_drop" && source.lastDropFrom != null && source.lastDropTo != null) Object.assign(vars, { from: source.lastDropFrom, to: source.lastDropTo });
  const host = /^host:(.+)$/.exec(source.lastErrorDetail ?? "");
  if (host) vars.host = host[1];
  return vars;
}

function makeFlag(code, vars, severity, source, { latest = null, beforeRun = null } = {}) {
  let message = sourceErrorMessage(code, vars);
  if (severity === "flag" && TRANSIENT.has(code)) {
    // Day 3+ of a transient failure (PO-13).
    const days = Math.max(SOURCE_ERRORS[code].escalateAfter ?? 3, source.consecutiveFailures ?? 0);
    vars.days = days;
    message = `We couldn't check this page for ${days} days in a row.`;
  } else if (severity === "muted" && TRANSIENT.has(code) && beforeRun && latest?.localDate && latest.localDate < beforeRun.today) {
    // Before today's scheduled run the failure is from an earlier day: never say "today" (R3-4, PO-R2-2).
    const when = latest.localDate === beforeRun.yesterday ? "yesterday" : "last time";
    message = `Couldn't check ${when}; will retry at ${beforeRun.retryAt}`;
  }
  return { code, message, actions: sourceErrorActions(code), severity, vars };
}

/**
 * The caller's flag for a source, or null (R2-2, R2-3). Decided from the source's **latest**
 * non-skipped check, not only `CompanySource.status`, so a page whose status is still OK or
 * PENDING but whose last check failed is never shown as fine (PO-1, QA-1):
 * - FAILED → that check's code. Transient codes are `muted` ("Couldn't check today; will retry.")
 *   while `consecutiveFailures` is under the code's `escalateAfter` (3), then `flag`.
 * - SUSPICIOUS → `suspicious_drop` (flag).
 * - OK but `complete:false` → `incomplete_check` (muted): "We could only read part of this page today."
 * With no check yet, a problem status still flags as before.
 * `beforeRun` (Today, while today's scheduled run hasn't happened): a muted transient flag from an
 * earlier day reads "Couldn't check yesterday; will retry at 6:00 AM PT" (R3-4).
 * @param {object} source CompanySource (status, lastErrorCode, lastErrorDetail, consecutiveFailures)
 * @param {{companyName?:string, latest?:{outcome:string, errorCode?:string|null, complete?:boolean, localDate?:string}|null,
 *   beforeRun?:{today:string, yesterday:string, retryAt:string}|null}} [ctx]
 * @returns {{code:string, message:string, actions:string[], severity:"flag"|"muted", vars:object}|null}
 */
export function flagFor(source, { companyName, latest = null, beforeRun = null } = {}) {
  if (source.status === "INACTIVE") return null;
  if (latest) {
    if (latest.outcome === "SUSPICIOUS") return makeFlag("suspicious_drop", detailVars(source, "suspicious_drop", companyName), "flag", source);
    if (latest.outcome === "FAILED") {
      const code = sourceCodeFor(latest.errorCode);
      const escalate = SOURCE_ERRORS[code].escalateAfter;
      const muted = TRANSIENT.has(code) && (source.consecutiveFailures ?? 0) < escalate;
      return makeFlag(code, detailVars(source, code, companyName), muted ? "muted" : "flag", source, { latest, beforeRun });
    }
    if (latest.outcome === "OK") {
      return latest.complete === false ? makeFlag("incomplete_check", { company: companyName }, "muted", source) : null;
    }
  }
  const code = source.lastErrorCode;
  if (!code || source.status === "OK" || source.status === "PENDING") return null;
  const entry = SOURCE_ERRORS[code];
  const muted = entry && entry.status === null && source.status !== "NEEDS_ATTENTION";
  return makeFlag(code, detailVars(source, code, companyName), muted ? "muted" : "flag", source);
}

/**
 * Latest non-skipped SourceCheck per source, with its run's local date.
 * @param {string[]} sourceIds
 * @param {{db?:object}} [options]
 * @returns {Promise<Map<string, {sourceId:string, outcome:string, createdAt:Date, localDate:string, errorCode:string|null, complete:boolean}>>}
 */
export async function latestChecks(sourceIds, { db = prisma } = {}) {
  if (sourceIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT DISTINCT ON (c."sourceId") c."sourceId", c."outcome"::text AS outcome, c."createdAt", c."errorCode", c."complete", c."httpStatus", r."localDate"
    FROM "SourceCheck" c JOIN "CheckRun" r ON r."id" = c."runId"
    WHERE c."sourceId" = ANY(${sourceIds}::text[]) AND c."outcome" <> 'SKIPPED'
    ORDER BY c."sourceId", c."createdAt" DESC`;
  return new Map(rows.map((r) => [r.sourceId, r]));
}

/**
 * Start a manual run over sources (Check now, a company's Check, retry, first check).
 * @param {{userId:string, sourceIds:string[], companyId?:string|null, matchWatch?:boolean}} input
 *   `matchWatch`: the caller just started watching `companyId`; its `match.watch` is enqueued in
 *   the run's transaction (R3-1, see createRunWithChecks).
 * @returns {Promise<{checkRunId:string, matchWorkItemId:string|null}>}
 */
export async function startManualRun({ userId, sourceIds, companyId = null, matchWatch = false }) {
  const r = await prisma.$transaction(
    (db) =>
      createRunWithChecks({
        db, trigger: "MANUAL", localDate: localDate(), sourceIds, requestedById: userId, companyId, skipRecentOk: true,
        matchWatch: matchWatch ? { userId, companyId } : null,
      }),
    RUN_TX
  );
  // A match item of a joined check may have finished while the run's transaction was open (S-1).
  await finishRunIfDone(r.checkRunId);
  return { checkRunId: r.checkRunId, matchWorkItemId: r.matchWorkItemId };
}

/**
 * Consume the per-user Check-now allowance.
 * @param {{id:string, role?:string}|string} user
 * @throws {FeatureError} 429 rate_limited
 */
export function consumeCheckNow(user) {
  // Admins: no Check-now window, only the burst rail (limit-policy.js). Accepts a user or (legacy) an id.
  const u = typeof user === "string" ? { id: user } : user;
  const rl = limitedOrBurst(u, `checknow:${u.id}`, { maxRequests: 1, windowMs: CHECK_NOW_WINDOW_MS });
  if (!rl.allowed) throw new FeatureError(429, "rate_limited", `You can check again in ${Math.ceil(rl.retryAfter / 60)} minutes.`, { retryAfter: rl.retryAfter });
}

/**
 * The caller's active sources, optionally for one company they watch.
 * @param {string} userId
 * @param {{companyId?:string}} [options]
 * @returns {Promise<string[]>}
 */
export async function userActiveSourceIds(userId, { companyId } = {}) {
  const rows = await prisma.sourceWatch.findMany({ where: { userId, paused: false, hidden: false, source: { adminPausedAt: null, ...(companyId ? { companyId } : {}) } }, select: { sourceId: true } });
  return rows.map((r) => r.sourceId);
}

/**
 * PATCH /api/sources/:id/watch.
 * @param {string} userId
 * @param {string} sourceId
 * @param {{paused?:boolean, label?:string|null}} changes already validated
 * @returns {Promise<object>} the SourceWatch
 */
export async function updateSourceWatch(userId, sourceId, changes) {
  await requireWatch(userId, sourceId);
  const data = {};
  if (changes.paused !== undefined) data.paused = changes.paused;
  if (changes.label !== undefined) data.label = changes.label;
  const watch = await prisma.sourceWatch.update({ where: { userId_sourceId: { userId, sourceId } }, data });
  if (changes.paused !== undefined) await syncSourceActivity(sourceId);
  return watch;
}

/**
 * DELETE /api/sources/:id/watch: removed for the caller only.
 * @param {string} userId
 * @param {string} sourceId
 * @returns {Promise<void>}
 */
export async function removeSourceWatch(userId, sourceId) {
  await requireWatch(userId, sourceId);
  await prisma.sourceWatch.update({ where: { userId_sourceId: { userId, sourceId } }, data: { hidden: true } });
  await syncSourceActivity(sourceId);
}

/**
 * Load a finished probe the caller owns (SEC-2): only via getForUser, `type = source.probe`,
 * DONE, and `ok` (or `not_found_or_empty` with Add anyway). URL, platform and key come only
 * from `resultJson`.
 * @param {{id:string, role:string}} user
 * @param {unknown} probeWorkItemId
 * @param {{addAnyway?:boolean}} [options]
 * @returns {Promise<{platform:string, platformKey:string, canonicalUrl:string, companyNameGuess:string, jobCount:number}>}
 * @throws {FeatureError}
 */
export async function loadProbeForUser(user, probeWorkItemId, { addAnyway = false } = {}) {
  if (typeof probeWorkItemId !== "string" || !probeWorkItemId) throw new FeatureError(400, "invalid_input", "Check the page first.", { field: "probeWorkItemId" });
  const item = await getForUser(probeWorkItemId, user.id, false);
  if (!item || item.type !== WORK_TYPES.SOURCE_PROBE) throw new FeatureError(400, "probe_invalid");
  if (item.status === "QUEUED" || item.status === "RUNNING") throw new FeatureError(409, "probe_not_ready");
  if (item.status !== "DONE" || !item.resultJson) throw new FeatureError(400, "probe_invalid");
  const r = item.resultJson;
  const candidate = r.ok ? r : addAnyway && r.errorCode === "not_found_or_empty" ? r.candidate : null;
  if (!candidate) throw new FeatureError(422, "probe_failed", typeof r.message === "string" ? r.message : undefined, { probeError: r.errorCode });
  const { platform, platformKey, canonicalUrl, companyNameGuess, jobCount } = candidate;
  if (typeof platform !== "string" || typeof platformKey !== "string" || typeof canonicalUrl !== "string") throw new FeatureError(400, "probe_invalid");
  return { platform, platformKey, canonicalUrl, companyNameGuess: String(companyNameGuess || platformKey).slice(0, 120), jobCount: Number(jobCount) || 0 };
}

/**
 * Find or create the shared source for a probe (dedupe by source only, SEC-2).
 * @param {object} db
 * @param {{platform:string, platformKey:string, canonicalUrl:string, companyNameGuess:string}} probe
 * @param {{userId:string, companyId?:string}} ctx `companyId` attaches a new source to this company
 * @returns {Promise<{source:object, created:boolean}>}
 */
export async function findOrCreateSource(db, probe, { userId, companyId }) {
  const existing = await db.companySource.findFirst({ where: { OR: [{ platform: probe.platform, platformKey: probe.platformKey }, { url: probe.canonicalUrl }] } });
  if (existing) return { source: existing, created: false };
  let cid = companyId;
  if (!cid) {
    const name = probe.companyNameGuess;
    const company = await db.company.create({ data: { name, normalizedName: normalizeName(name) } });
    cid = company.id;
  }
  const source = await db.companySource.create({
    data: { companyId: cid, platform: probe.platform, platformKey: probe.platformKey, url: probe.canonicalUrl, status: "PENDING", verifiedAt: new Date(), addedById: userId },
  });
  return { source, created: true };
}

/**
 * The per-company source cap (R3-5, SEC-R2-3), for every path that makes a SourceWatch visible.
 * Call inside the transaction that does so: it locks the caller's WatchedCompany row (FOR UPDATE),
 * so parallel adds for one company are serialised, then counts the caller's visible pages of the
 * company other than `exceptSourceId` (the page a replace is about to hide).
 * @param {object} db transaction client
 * @param {{userId:string, companyId:string, exceptSourceId?:string|null}} input
 * @returns {Promise<void>}
 * @throws {FeatureError} 409 source_limit
 */
export async function assertSourceRoom(db, { userId, companyId, exceptSourceId = null }) {
  await db.$queryRaw`SELECT "id" FROM "WatchedCompany" WHERE "userId" = ${userId} AND "companyId" = ${companyId} FOR UPDATE`;
  if (!(await limitsApplyFor(db, userId))) return; // admins: no per-company page cap (limit-policy.js)
  const mine = await db.sourceWatch.count({
    where: { userId, hidden: false, source: { companyId }, ...(exceptSourceId ? { sourceId: { not: exceptSourceId } } : {}) },
  });
  if (mine >= MAX_SOURCES_PER_COMPANY) throw new FeatureError(409, "source_limit");
}

/**
 * The $0-account limit on general careers pages (SEC-P2-5 (6), sources review R6): when `source` is
 * a GENERIC_HTML page, call the adapter's `assertGenericWatchRoom` with the user's AI budget. Call it
 * inside the transaction that makes the watch visible, next to `assertSourceRoom`.
 * @param {object} db transaction client
 * @param {{userId:string, source:{platform:string}, exceptSourceId?:string|null}} input
 * @returns {Promise<void>}
 * @throws {FeatureError} 409 generic_page_limit
 */
export async function assertGenericRoom(db, { userId, source, exceptSourceId = null }) {
  if (source?.platform !== "GENERIC_HTML") return;
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true, aiDailyBudgetCents: true } });
  if (!limitsApply(user)) return; // admins: no generic-page cap (limit-policy.js)
  try {
    await assertGenericWatchRoom(db, { userId, budgetCents: userBudgetCents(user), exceptSourceId });
  } catch (err) {
    // The adapter reports the limit as source_limit {limit:"generic_html"}; the API code is generic_page_limit.
    if (err?.code === "source_limit" && err.extra?.limit === "generic_html") throw new FeatureError(409, "generic_page_limit");
    throw err;
  }
}

/**
 * Lowercase, punctuation and legal suffixes stripped ("Acme, Inc." → "acme").
 * @param {string} name
 * @returns {string}
 */
export function normalizeName(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(inc|llc|ltd|corp|corporation|co|company|plc|gmbh|lp|llp)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * POST /api/sources/:id/replace {probeWorkItemId}: link a new source to the same company; the
 * old one becomes inactive for the caller. The new source's first OK check is a baseline.
 * @param {{id:string, role:string}} user
 * @param {string} sourceId
 * @param {unknown} probeWorkItemId
 * @returns {Promise<{source:object, checkRunId:string, matchWorkItemId:string}>}
 */
export async function replaceSource(user, sourceId, probeWorkItemId) {
  await requireWatch(user.id, sourceId);
  const old = await prisma.companySource.findUnique({ where: { id: sourceId } });
  const probe = await loadProbeForUser(user, probeWorkItemId);
  const { source } = await prisma.$transaction(async (db) => {
    const found = await findOrCreateSource(db, probe, { userId: user.id, companyId: old.companyId });
    if (found.source.id === old.id) throw new FeatureError(409, "invalid_input", "That's the same hiring page. Paste the new link.", { field: "probeWorkItemId" });
    if (found.source.companyId !== old.companyId) throw new FeatureError(409, "source_belongs_to_other_company", undefined, { companyId: found.source.companyId });
    await assertSourceRoom(db, { userId: user.id, companyId: old.companyId, exceptSourceId: sourceId });
    await assertGenericRoom(db, { userId: user.id, source: found.source, exceptSourceId: sourceId }); // R6: the replaced page is hidden
    await db.sourceWatch.upsert({
      where: { userId_sourceId: { userId: user.id, sourceId: found.source.id } },
      create: { userId: user.id, sourceId: found.source.id },
      update: { hidden: false, paused: false },
    });
    await db.sourceWatch.update({ where: { userId_sourceId: { userId: user.id, sourceId } }, data: { hidden: true, replacedBySourceId: found.source.id } });
    // Per-user successor (SEC-P2-17, V1-19): only an admin writes the shared replacedById.
    if (user.role === "ADMIN" && !old.replacedById) await db.companySource.update({ where: { id: sourceId }, data: { replacedById: found.source.id } });
    return found;
  }, RUN_TX);
  await syncSourceActivity(sourceId);
  await syncSourceActivity(source.id);
  const { checkRunId, matchWorkItemId } = await startManualRun({ userId: user.id, sourceIds: [source.id], companyId: old.companyId, matchWatch: true });
  return { source, checkRunId, matchWorkItemId };
}

/**
 * POST /api/sources/:id/retry: 1 per source per 15 min per user, counted against Check now.
 * @param {{id:string}} user
 * @param {string} sourceId
 * @returns {Promise<{checkRunId:string}>}
 */
export async function retrySource(user, sourceId) {
  const w = await requireWatch(user.id, sourceId);
  if (w.paused) throw new FeatureError(409, "source_inactive", "This hiring page is paused for you. Resume it first.");
  const paused = await prisma.companySource.findUnique({ where: { id: sourceId }, select: { adminPausedAt: true } });
  if (paused?.adminPausedAt) throw new FeatureError(409, "source_inactive", "An administrator paused checks for this hiring page.");
  const rl = limitedOrBurst(user, `retry:${user.id}:${sourceId}`, { maxRequests: 1, windowMs: RETRY_WINDOW_MS });
  if (!rl.allowed) throw new FeatureError(429, "rate_limited", `You can retry this page in ${Math.ceil(rl.retryAfter / 60)} minutes.`, { retryAfter: rl.retryAfter });
  consumeCheckNow(user);
  const source = await prisma.companySource.findUnique({ where: { id: sourceId }, select: { companyId: true } });
  return startManualRun({ userId: user.id, sourceIds: [sourceId], companyId: source.companyId });
}

/**
 * POST /api/sources/:id/accept-drop (Brief v1 change 5). A regular user hides this source's open
 * matches for themselves ("Hide these for me"). An admin enqueues a fresh check that skips only
 * the drop rule; the closing is audited by the check.
 * @param {{id:string, role:string}} user
 * @param {string} sourceId
 * @returns {Promise<{mode:"hidden_for_me", hidden:number}|{mode:"recheck", checkRunId:string}>}
 */
export async function acceptDrop(user, sourceId) {
  await requireWatch(user.id, sourceId);
  if (user.role === "ADMIN") {
    await prisma.adminAudit.create({ data: { actorId: user.id, action: "source.accept_drop_requested", targetType: "CompanySource", targetId: sourceId } });
    // A MANUAL run, so the result is a SourceCheck like any other (Today reads the latest one).
    const source = await prisma.companySource.findUnique({ where: { id: sourceId }, select: { companyId: true } });
    const r = await prisma.$transaction(
      (db) => createRunWithChecks({ db, trigger: "MANUAL", localDate: localDate(), sourceIds: [sourceId], requestedById: user.id, companyId: source.companyId, payloadExtra: { acceptDrop: true, actorId: user.id } }),
      RUN_TX
    );
    await finishRunIfDone(r.checkRunId);
    return { mode: "recheck", checkRunId: r.checkRunId };
  }
  const { count } = await prisma.jobMatch.updateMany({ where: { userId: user.id, hiddenByUser: false, posting: { sourceId, closedAt: null } }, data: { hiddenByUser: true } });
  await dismissFlag(user.id, sourceId);
  return { mode: "hidden_for_me", hidden: count };
}

/**
 * "Dismiss for today": hide the caller's flag for this source until a run with a later local date.
 * @param {string} userId
 * @param {string} sourceId
 * @returns {Promise<{untilRunLocalDate:string}>}
 */
export async function dismissFlag(userId, sourceId) {
  await requireWatch(userId, sourceId);
  const until = localDate();
  await prisma.flagDismissal.upsert({ where: { userId_sourceId: { userId, sourceId } }, create: { userId, sourceId, untilRunLocalDate: until }, update: { untilRunLocalDate: until } });
  return { untilRunLocalDate: until };
}
