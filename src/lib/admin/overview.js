/**
 * Read models for the admin portal (/api/admin/*). Structure adapted from AhaReading
 * src/lib/admin.js on 2026-11-27. Route handlers stay thin; every query here is admin-only and
 * returns counts, metadata and redacted log detail only (rendered as text, Brief v1 change 37).
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import prisma from "../db.js";
import { logger } from "../logger.js";
import { smtpState, deliveryHealth } from "../mailer.js";
import { aiBackend, modelFor } from "../ai/client.js";
import { budgetSettings } from "../ai/budget.js";
import { startOfLocalDay, localNow } from "../time.js";
import { getFindings, getEnvironmentChecks, getWorkerStatus } from "./diagnostics.js";
import { redact } from "../redact.js";
import { SOURCE_ERRORS } from "../sources/errors.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const iso = (d) => (d ? new Date(d).toISOString() : null);
const clampLimit = (limit, fallback, max) => Math.min(Math.max(Number(limit) || fallback, 1), max);

/**
 * Error log. Resolved entries are hidden unless asked for; the hidden count is always
 * returned so the UI can offer "Show N resolved" (Leeway rule 49b).
 * @param {{includeResolved?:boolean, limit?:number, level?:string, source?:string}} [options]
 */
export async function getLogs({ includeResolved = false, limit = 100, level, source } = {}) {
  const filter = { ...(level ? { level } : {}), ...(source ? { source } : {}) };
  const where = includeResolved ? filter : { ...filter, resolvedAt: null };
  const [entries, resolvedCount] = await Promise.all([
    prisma.logEntry.findMany({ where, orderBy: { lastSeenAt: "desc" }, take: clampLimit(limit, 100, 500) }),
    prisma.logEntry.count({ where: { ...filter, resolvedAt: { not: null } } }),
  ]);
  return {
    entries: entries.map((e) => ({
      id: e.id, level: e.level, source: e.source, message: e.message, detail: e.detail, firstDetail: e.firstDetail ?? null,
      count: e.count, firstSeenAt: iso(e.createdAt), lastSeenAt: iso(e.lastSeenAt), resolvedAt: iso(e.resolvedAt), resolved: e.resolvedAt !== null,
    })),
    resolvedCount,
    includeResolved,
  };
}

/**
 * Mark one log entry resolved; it reappears if the fingerprint recurs (Leeway rule 44).
 * @param {string} id
 * @returns {Promise<{id:string, resolvedAt:string}|null>}
 */
export async function resolveLog(id) {
  const now = new Date();
  const { count } = await prisma.logEntry.updateMany({ where: { id }, data: { resolvedAt: now } });
  return count === 0 ? null : { id, resolvedAt: now.toISOString() };
}

/**
 * AI ledger: recent calls, today's spend vs ceilings, grouping by feature/model/outcome, and (phase 2,
 * P2-5) today's spend per feature: research features combine their gather and extract steps, with the
 * split shown, and generic-page spend is compared with its AI_GENERIC_SHARE sub-ceiling.
 * @param {{limit?:number}} [options]
 */
export async function getAiCalls({ limit = 100 } = {}) {
  const dayStart = startOfLocalDay();
  const since = new Date(Date.now() - DAY_MS);
  const [recent, groups, today, topUsers, featureToday] = await Promise.all([
    prisma.aiCall.findMany({ orderBy: { createdAt: "desc" }, take: clampLimit(limit, 100, 500) }),
    prisma.aiCall.groupBy({
      by: ["feature", "model", "outcome"], where: { createdAt: { gte: since } },
      _count: { _all: true }, _sum: { inputTokens: true, outputTokens: true, cacheReadTokens: true, costMicros: true }, _avg: { latencyMs: true },
    }),
    prisma.aiCall.aggregate({ where: { createdAt: { gte: dayStart } }, _sum: { costMicros: true } }),
    prisma.aiCall.groupBy({ by: ["userId"], where: { createdAt: { gte: dayStart }, userId: { not: null } }, _sum: { costMicros: true }, orderBy: { _sum: { costMicros: "desc" } }, take: 10 }),
    prisma.aiCall.groupBy({ by: ["feature"], where: { createdAt: { gte: dayStart } }, _count: { _all: true }, _sum: { costMicros: true, webSearches: true } }),
  ]);
  const settings = budgetSettings();
  const perFeature = new Map();
  for (const g of featureToday ?? []) {
    const step = /\.(gather|extract)$/.exec(g.feature)?.[1] ?? null;
    const feature = step ? g.feature.slice(0, -(step.length + 1)) : g.feature;
    const row = perFeature.get(feature) ?? { feature, calls: 0, costMicros: 0, webSearches: 0, gatherCents: null, extractCents: null };
    row.calls += g._count._all;
    row.costMicros += g._sum.costMicros ?? 0;
    row.webSearches += g._sum.webSearches ?? 0;
    if (step) row[`${step}Cents`] = (row[`${step}Cents`] ?? 0) + Math.round((g._sum.costMicros ?? 0) / 10_000);
    perFeature.set(feature, row);
  }
  const spendByFeature = [...perFeature.values()]
    .map(({ costMicros, ...r }) => ({ ...r, costCents: Math.round(costMicros / 10_000) }))
    .sort((a, b) => b.costCents - a.costCents || a.feature.localeCompare(b.feature));
  return {
    backend: aiBackend(),
    models: { strong: modelFor("strong"), fast: modelFor("fast") },
    today: {
      spentCents: Math.round((today?._sum?.costMicros ?? 0) / 10_000), globalCeilingCents: settings.globalCents,
      genericCeilingCents: Math.floor(settings.globalCents * settings.genericShare),
    },
    spendByFeature,
    last24h: groups.map((g) => ({
      feature: g.feature, model: g.model, outcome: g.outcome, calls: g._count._all,
      inputTokens: g._sum.inputTokens ?? 0, outputTokens: g._sum.outputTokens ?? 0, cacheReadTokens: g._sum.cacheReadTokens ?? 0,
      costCents: Math.round((g._sum.costMicros ?? 0) / 10_000), avgLatencyMs: g._avg.latencyMs == null ? null : Math.round(g._avg.latencyMs),
    })),
    topUsers: topUsers.map((u) => ({ userId: u.userId, costCents: Math.round((u._sum.costMicros ?? 0) / 10_000) })),
    recent: recent.map((c) => ({
      id: c.id, userId: c.userId, feature: c.feature, model: c.model, outcome: c.outcome, inputTokens: c.inputTokens, outputTokens: c.outputTokens,
      cacheReadTokens: c.cacheReadTokens, cacheWriteTokens: c.cacheWriteTokens, webSearches: c.webSearches, costMicros: c.costMicros,
      latencyMs: c.latencyMs, detail: c.detail, createdAt: iso(c.createdAt),
    })),
  };
}

/**
 * Check runs, newest first.
 * @param {{limit?:number, trigger?:"SCHEDULED"|"MANUAL"}} [options]
 */
export async function getCheckRuns({ limit = 50, trigger } = {}) {
  const runs = await prisma.checkRun.findMany({ where: trigger ? { trigger } : {}, orderBy: { createdAt: "desc" }, take: clampLimit(limit, 50, 200) });
  return { runs: runs.map((r) => ({ ...r, startedAt: iso(r.startedAt), finishedAt: iso(r.finishedAt), createdAt: iso(r.createdAt) })) };
}

/**
 * One run with its per-source results.
 * @param {string} id
 * @returns {Promise<object|null>}
 */
export async function getCheckRun(id) {
  const run = await prisma.checkRun.findUnique({
    where: { id },
    include: { checks: { orderBy: { createdAt: "asc" }, include: { source: { select: { id: true, label: true, url: true, platform: true, company: { select: { id: true, name: true } } } } } } },
  });
  if (!run) return null;
  return {
    run: { ...run, checks: undefined, startedAt: iso(run.startedAt), finishedAt: iso(run.finishedAt), createdAt: iso(run.createdAt) },
    checks: run.checks.map((c) => ({
      id: c.id, outcome: c.outcome, errorCode: c.errorCode, adminHint: c.errorCode ? SOURCE_ERRORS[c.errorCode]?.adminHint ?? null : null,
      httpStatus: c.httpStatus, jobCount: c.jobCount, complete: c.complete,
      newCount: c.newCount, closedCount: c.closedCount, durationMs: c.durationMs, createdAt: iso(c.createdAt),
      source: { id: c.source.id, label: c.source.label, url: c.source.url, platform: c.source.platform }, company: c.source.company,
    })),
  };
}

const LAST_CHECKS = 5;

async function lastChecksFor(sourceIds, n = LAST_CHECKS) {
  if (sourceIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw`
    SELECT * FROM (
      SELECT c."id", c."runId", c."sourceId", c."outcome"::text AS outcome, c."errorCode", c."httpStatus", c."jobCount", c."complete", c."durationMs", c."createdAt",
        row_number() OVER (PARTITION BY c."sourceId" ORDER BY c."createdAt" DESC) AS rn
      FROM "SourceCheck" c WHERE c."sourceId" = ANY(${sourceIds}::text[]) AND c."outcome" <> 'SKIPPED') t
    WHERE t.rn <= ${n}
    ORDER BY t."sourceId", t."createdAt" DESC`;
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.sourceId)) map.set(r.sourceId, []);
    map.get(r.sourceId).push({ id: r.id, runId: r.runId, outcome: r.outcome, errorCode: r.errorCode, httpStatus: r.httpStatus, jobCount: r.jobCount, complete: r.complete, durationMs: r.durationMs, createdAt: iso(r.createdAt) });
  }
  return map;
}

function sourceRow(s, active, checks) {
  const hint = s.lastErrorCode ? SOURCE_ERRORS[s.lastErrorCode]?.adminHint ?? null : null;
  return {
    id: s.id, label: s.label, url: s.url, platform: s.platform, platformKey: s.platformKey, status: s.status, statusSince: iso(s.statusSince),
    lastCheckedAt: iso(s.lastCheckedAt), lastOkAt: iso(s.lastOkAt), lastJobCount: s.lastJobCount, consecutiveFailures: s.consecutiveFailures,
    lastErrorCode: s.lastErrorCode, adminHint: hint, lastErrorDetail: s.lastErrorDetail ? redact(s.lastErrorDetail) : null,
    httpStatus: checks[0]?.httpStatus ?? null, lastRunId: checks[0]?.runId ?? null,
    company: s.company, adminPausedAt: iso(s.adminPausedAt),
    watchers: s._count.watches, activeWatchers: active,
  };
}

/**
 * Every source with status, watcher counts, the error's meaning (`adminHint`), the redacted
 * detail, HTTP status and the last 5 checks (R2-13, PO-11). `q` searches the company name.
 * @param {{status?:string, platform?:string, q?:string, limit?:number}} [options]
 */
export async function getSources({ status, platform, q, limit = 500 } = {}) {
  const where = { ...(status ? { status } : {}), ...(platform ? { platform } : {}), ...(q ? { company: { name: { contains: q, mode: "insensitive" } } } : {}) };
  const sources = await prisma.companySource.findMany({
    where, orderBy: [{ consecutiveFailures: "desc" }, { lastCheckedAt: "asc" }], take: clampLimit(limit, 500, 2000),
    include: { company: { select: { id: true, name: true } }, _count: { select: { watches: { where: { hidden: false } } } } },
  });
  const active = await prisma.sourceWatch.groupBy({ by: ["sourceId"], where: { paused: false, hidden: false, sourceId: { in: sources.map((s) => s.id) } }, _count: { _all: true } });
  const activeMap = new Map(active.map((a) => [a.sourceId, a._count._all]));
  const checks = await lastChecksFor(sources.map((s) => s.id));
  return {
    sources: sources.map((s) => {
      const recent = checks.get(s.id) ?? [];
      return { ...sourceRow(s, activeMap.get(s.id) ?? 0, recent), lastChecks: recent };
    }),
  };
}

/**
 * One source for the admin drill-down (R2-13, Frontend R-1): the list-row fields plus its last 5 checks.
 * @param {string} id
 * @returns {Promise<{source:object, checks:object[]}|null>}
 */
export async function getSource(id) {
  const s = await prisma.companySource.findUnique({
    where: { id },
    include: { company: { select: { id: true, name: true } }, _count: { select: { watches: { where: { hidden: false } } } } },
  });
  if (!s) return null;
  const active = await prisma.sourceWatch.count({ where: { sourceId: id, paused: false, hidden: false } });
  const checks = (await lastChecksFor([id])).get(id) ?? [];
  return { source: sourceRow(s, active, checks), checks };
}

/**
 * Work queue: counts by status and type, oldest ready age, and recent items.
 * @param {{status?:string, type?:string, limit?:number}} [options]
 */
export async function getWork({ status, type, limit = 100 } = {}) {
  const where = { ...(status ? { status } : {}), ...(type ? { type } : {}) };
  const [items, byStatusType, oldest] = await Promise.all([
    prisma.workItem.findMany({ where, orderBy: { createdAt: "desc" }, take: clampLimit(limit, 100, 500) }),
    prisma.workItem.groupBy({ by: ["status", "type"], where: { createdAt: { gte: new Date(Date.now() - 7 * DAY_MS) } }, _count: { _all: true } }),
    prisma.workItem.findFirst({ where: { status: "QUEUED", runAfter: { lte: new Date() } }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
  ]);
  return {
    counts: byStatusType.map((g) => ({ status: g.status, type: g.type, count: g._count._all })),
    oldestQueuedAgeMs: oldest ? Date.now() - oldest.createdAt.getTime() : null,
    items: items.map((w) => ({
      id: w.id, type: w.type, status: w.status, priority: w.priority, attempts: w.attempts, maxAttempts: w.maxAttempts, scheduled: w.scheduled,
      dedupeKey: w.dedupeKey, requestedById: w.requestedById, errorCode: w.errorCode, errorMessage: w.errorMessage,
      lockedBy: w.lockedBy, runAfter: iso(w.runAfter), createdAt: iso(w.createdAt), finishedAt: iso(w.finishedAt),
    })),
  };
}

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../prisma/migrations");

async function migrationStatus() {
  let expected = [];
  try {
    expected = readdirSync(MIGRATIONS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    expected = [];
  }
  const applied = await prisma.$queryRaw`SELECT "migration_name" FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL ORDER BY "finished_at"`;
  const names = applied.map((r) => r.migration_name);
  return { applied: names.length, latest: names.at(-1) ?? null, pending: expected.filter((n) => !names.includes(n)) };
}

/** Infrastructure tab: env presence, SMTP, AI backend, DB latency, migrations, worker, build. Never values. */
export async function getInfrastructure() {
  const started = Date.now();
  let database;
  try {
    await prisma.$queryRaw`SELECT 1`;
    database = { ok: true, latencyMs: Date.now() - started };
  } catch {
    database = { ok: false, latencyMs: Date.now() - started };
  }
  return {
    environment: getEnvironmentChecks(),
    nodeEnv: process.env.NODE_ENV ?? null,
    railway: Boolean(process.env.RAILWAY_ENVIRONMENT),
    build: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 12) ?? "dev",
    database,
    migrations: await migrationStatus().catch(() => null),
    worker: await getWorkerStatus().catch(() => null),
    smtp: { state: smtpState(), ...deliveryHealth() },
    ai: { backend: aiBackend(), strong: modelFor("strong"), fast: modelFor("fast") },
    usajobs: { keySet: Boolean(process.env.USAJOBS_API_KEY), userAgentEmailSet: Boolean(process.env.USAJOBS_USER_AGENT_EMAIL) },
  };
}

function guarded(name, promise) {
  return promise.catch((err) => {
    logger.error("admin", "Admin overview section failed", { section: name, detail: err?.message });
    return { error: "unavailable", message: "This section could not be loaded. Refresh to retry." };
  });
}

async function todayRun() {
  const local = localNow();
  const run = await prisma.checkRun.findUnique({ where: { scheduleKey: `daily:${local.date}` } });
  return { localDate: local.date, localTime: local.time, run: run ? { ...run, startedAt: iso(run.startedAt), finishedAt: iso(run.finishedAt), createdAt: iso(run.createdAt) } : null };
}

async function newUsers() {
  const since = new Date(Date.now() - 7 * DAY_MS);
  const [count, total] = await Promise.all([prisma.user.count({ where: { createdAt: { gte: since } } }), prisma.user.count()]);
  return { lastWeek: count, total };
}

async function queueDepth() {
  const groups = await prisma.workItem.groupBy({ by: ["type"], where: { status: { in: ["QUEUED", "RUNNING"] } }, _count: { _all: true } });
  return groups.map((g) => ({ type: g.type, active: g._count._all }));
}

/** Everything the Overview tab needs in one request; each section degrades on its own (Leeway rule 49h). */
export async function getOverview() {
  const [findings, today, worker, queue, ai, users, logs] = await Promise.all([
    guarded("findings", getFindings()),
    guarded("todayRun", todayRun()),
    guarded("worker", getWorkerStatus()),
    guarded("queue", queueDepth()),
    guarded("aiCalls", getAiCalls({ limit: 10 })),
    guarded("users", newUsers()),
    guarded("logs", getLogs({ limit: 10 })),
  ]);
  const counts = { high: 0, medium: 0, low: 0 };
  if (Array.isArray(findings)) for (const f of findings) counts[f.severity] += 1;
  const headline = !Array.isArray(findings)
    ? { status: "unknown", counts }
    : { status: counts.high > 0 ? "act_now" : counts.medium > 0 ? "worth_a_look" : "healthy", counts };
  return { generatedAt: new Date().toISOString(), headline, findings, todayRun: today, worker, queue, aiCalls: ai, users, logs };
}

/** @returns {Promise<{registrationOpen:boolean, updatedAt:string|null, updatedById:string|null}>} */
export async function getSettings() {
  const row = await prisma.appSetting.findUnique({ where: { id: "app" } });
  return { registrationOpen: row ? row.registrationOpen : true, updatedAt: iso(row?.updatedAt), updatedById: row?.updatedById ?? null };
}

/**
 * @param {{registrationOpen:boolean, actorId:string}} input
 * @returns {Promise<{registrationOpen:boolean, updatedAt:string|null, updatedById:string|null}>}
 */
export async function updateSettings({ registrationOpen, actorId }) {
  await prisma.$transaction([
    prisma.appSetting.upsert({ where: { id: "app" }, create: { id: "app", registrationOpen, updatedById: actorId }, update: { registrationOpen, updatedById: actorId } }),
    prisma.adminAudit.create({ data: { actorId, action: "registration.toggle", targetType: "AppSetting", targetId: "app", detailJson: { registrationOpen } } }),
  ]);
  return getSettings();
}
