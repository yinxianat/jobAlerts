/**
 * One source check (plan §10.3–10.4, Brief v1 changes 5, 12, 26, 29; ENG-7, ENG-13, ENG-25).
 * The product's core guarantee lives here: a FAILED or SUSPICIOUS check changes **nothing**
 * about postings, and only an OK **complete** result closes any.
 *
 * - FAILED: a retryable error with attempts left is deferred (nothing written; the queue
 *   retries). On the final attempt the source records the error; `consecutiveFailures`
 *   increments at most once per localDate.
 * - An API `not_found` re-probes the board page once to tell `platform_changed` and
 *   `redirected_away` from a plain `not_found`.
 * - SUSPICIOUS: 0 jobs after ≥ 1, or an ≥ 80% drop from ≥ 5. The same drop on 3 consecutive
 *   daily complete checks is accepted automatically on the next one (Brief v1 change 5). An
 *   admin "accept drop" re-check skips only the drop rule and is audited.
 */
import prisma from "../db.js";
import { logger } from "../logger.js";
import { redact } from "../redact.js";
import { localDate as toLocalDate } from "../time.js";
import { politeFetch } from "./fetcher.js";
import { SourceError, SOURCE_ERRORS, statusForFailure } from "./errors.js";
import { adapterFor, detectFromUrl, detectUnsupported, PLATFORM_HOSTS } from "./adapters/index.js";
import { applyOkResult } from "./diff.js";
import { tryUrl } from "./adapters/common.js";
import { PLATFORM_LABELS } from "../catalog/index.js";

/** Consecutive identical daily drops after which the next one is accepted (Brief v1 change 5). */
export const AUTO_ACCEPT_AFTER = 3;

/**
 * Judge a successful fetch (plan §10.4, Brief v1 change 26). Pure.
 * @param {number|null|undefined} previousCount the source's lastJobCount (complete OK checks only)
 * @param {{jobs:unknown[]}} result
 * @returns {"OK"|"SUSPICIOUS"}
 */
export function judgeResult(previousCount, result) {
  const prev = Number.isFinite(previousCount) ? previousCount : 0;
  const count = Array.isArray(result?.jobs) ? result.jobs.length : 0;
  if (count === 0 && prev >= 1) return "SUSPICIOUS";
  if (prev >= 5 && count <= prev * 0.2) return "SUSPICIOUS";
  return "OK";
}

const DROP_DETAIL = /^drop:(\d+)->(\d+)$/;

/** @param {string|null} detail @returns {{from:number, to:number}|null} */
function parseDrop(detail) {
  const m = DROP_DETAIL.exec(detail ?? "");
  return m ? { from: Number(m[1]), to: Number(m[2]) } : null;
}

/**
 * After an API 404, look at the board page itself once (ENG-13).
 * @returns {Promise<SourceError>}
 */
async function reprobeNotFound(source, original, { signal, fetcher, companyName }) {
  if (source.platform === "USAJOBS") return original;
  let page;
  try {
    page = await fetcher(source.url, { signal, accept: "html" });
  } catch {
    return original;
  }
  const finalHost = tryUrl(page.url)?.hostname.toLowerCase() ?? "";
  const moved = detectFromUrl(page.url);
  const unsupported = detectUnsupported(page.url);
  const to = moved?.platform ?? unsupported;
  if (to && to !== source.platform) {
    return new SourceError("platform_changed", { httpStatus: original.httpStatus, detail: `to:${to}`, vars: { company: companyName, from: PLATFORM_LABELS[source.platform], to: PLATFORM_LABELS[to] } });
  }
  if (finalHost && !(PLATFORM_HOSTS[source.platform] ?? []).includes(finalHost)) {
    return new SourceError("redirected_away", { httpStatus: original.httpStatus, detail: `host:${finalHost}`.slice(0, 200), vars: { host: finalHost } });
  }
  return original;
}

/**
 * Record a final failure on the source: status, error code, and `consecutiveFailures` (at most
 * +1 per localDate). Used by `checkSource` and by the terminal-failure hook (R2-5).
 * @param {object} source CompanySource row
 * @param {{code:string, detail?:string}} err
 * @param {{localDate:string}} options
 * @returns {Promise<void>}
 */
export async function recordFailure(source, err, { localDate }) {
  const sameDay = source.lastFailureDate === localDate;
  const consecutiveFailures = sameDay ? source.consecutiveFailures : source.consecutiveFailures + 1;
  const status = statusForFailure(err.code, { currentStatus: source.status, consecutiveFailures });
  const now = new Date();
  await prisma.companySource.update({
    where: { id: source.id },
    data: {
      status,
      ...(status !== source.status ? { statusSince: now } : {}),
      lastCheckedAt: now,
      consecutiveFailures,
      lastFailureDate: localDate,
      lastErrorCode: err.code,
      lastErrorDetail: redact(err.detail ?? "").slice(0, 500) || null,
    },
  });
  if (SOURCE_ERRORS[err.code]?.critical) {
    logger.critical("source", err.code === "not_configured" ? "A source platform is not configured on this deployment" : "Adapter could not parse a source response", { platform: source.platform, sourceId: source.id, detail: redact(err.detail ?? "") });
  }
}

async function recordSuspicious(source, { from, to, daily, complete }) {
  const prior = source.lastErrorCode === "suspicious_drop" ? parseDrop(source.lastErrorDetail) : null;
  const same = prior && prior.from === from && prior.to === to;
  // The streak counts daily complete checks only; manual checks leave it alone.
  const streak = daily && complete ? (same ? source.sameDropStreak + 1 : 1) : source.sameDropStreak;
  const now = new Date();
  await prisma.companySource.update({
    where: { id: source.id },
    data: {
      status: "NEEDS_ATTENTION",
      ...(source.status !== "NEEDS_ATTENTION" ? { statusSince: now } : {}),
      lastCheckedAt: now,
      lastErrorCode: "suspicious_drop",
      lastErrorDetail: `drop:${from}->${to}`,
      sameDropStreak: streak,
    },
  });
}

/**
 * Check one source and apply the result.
 * @param {string} sourceId
 * @param {{runId?:string, runIds?:string[], signal?:AbortSignal, finalAttempt?:boolean, acceptDrop?:boolean,
 *   actorId?:string|null, localDate?:string, fetcher?:Function, deadlineAt?:number,
 *   onDiff?:(tx:object, ids:{newIds:string[], changedIds:string[]})=>Promise<void>}} [options]
 *   `finalAttempt` false defers a retryable failure to the queue; `fetcher` is a test seam;
 *   `deadlineAt` lets a paging adapter stop early with complete:false (ENG-R1-8); `onDiff` runs
 *   inside the diff transaction, so follow-up work commits with the postings (R2-7).
 * @returns {Promise<{outcome:"OK"|"SUSPICIOUS"|"FAILED", newCount:number, closedCount:number, errorCode?:string,
 *   deferred?:boolean, retryable?:boolean, httpStatus?:number|null, jobCount?:number|null, complete?:boolean,
 *   durationMs:number, matchPostingIds:string[], vars?:object}>}
 */
export async function checkSource(sourceId, { runId, runIds, signal, finalAttempt = true, acceptDrop = false, actorId = null, localDate, fetcher = politeFetch, deadlineAt, onDiff } = {}) {
  const started = Date.now();
  const checkStartedAt = new Date(started);
  const day = localDate ?? toLocalDate();
  const empty = { newCount: 0, closedCount: 0, matchPostingIds: [] };
  const source = await prisma.companySource.findUnique({ where: { id: sourceId }, include: { company: { select: { name: true } } } });
  if (!source) return { outcome: "FAILED", errorCode: "not_found", durationMs: 0, ...empty };
  const adapter = adapterFor(source.platform);

  let result;
  try {
    if (!adapter) throw new SourceError("not_configured", { detail: "no_adapter" });
    result = await adapter.fetchJobs({ platformKey: source.platformKey, url: source.url }, { signal, fetcher, deadlineAt });
  } catch (thrown) {
    let err = thrown instanceof SourceError ? thrown : new SourceError(signal?.aborted ? "timeout" : "parse_error", { detail: redact(thrown?.message ?? "error").slice(0, 200) });
    if (err.code === "not_found") err = await reprobeNotFound(source, err, { signal, fetcher, companyName: source.company?.name });
    const durationMs = Date.now() - started;
    if (err.retryable && !finalAttempt) {
      return { outcome: "FAILED", errorCode: err.code, deferred: true, retryable: true, httpStatus: err.httpStatus ?? null, durationMs, ...empty };
    }
    await recordFailure(source, err, { localDate: day });
    return { outcome: "FAILED", errorCode: err.code, retryable: err.retryable, httpStatus: err.httpStatus ?? null, durationMs, vars: err.vars, ...empty };
  }

  const ids = runIds ?? (runId ? [runId] : []);
  const daily = ids.length ? (await prisma.checkRun.count({ where: { id: { in: ids }, trigger: "SCHEDULED" } })) > 0 : false;
  const from = source.lastJobCount ?? 0;
  const to = result.jobs.length;
  let verdict = judgeResult(source.lastJobCount, result);
  let closeReason = "COMPANY";
  if (verdict === "SUSPICIOUS" && acceptDrop && result.complete) {
    verdict = "OK";
    closeReason = "ADMIN_ACCEPTED_DROP";
  }
  if (verdict === "SUSPICIOUS" && daily && result.complete && source.sameDropStreak >= AUTO_ACCEPT_AFTER) {
    const prior = parseDrop(source.lastErrorDetail);
    if (source.lastErrorCode === "suspicious_drop" && prior && prior.from === from && prior.to === to) verdict = "OK";
  }
  if (verdict === "SUSPICIOUS") {
    await recordSuspicious(source, { from, to, daily, complete: result.complete });
    return { outcome: "SUSPICIOUS", errorCode: "suspicious_drop", jobCount: to, complete: result.complete, durationMs: Date.now() - started, vars: { company: source.company?.name, from, to }, ...empty };
  }

  const diff = await applyOkResult({ source, jobs: result.jobs, complete: result.complete, checkStartedAt, closeReason, onDiff });
  if (closeReason === "ADMIN_ACCEPTED_DROP") {
    await prisma.adminAudit.create({
      data: { actorId, action: "source.accept_drop", targetType: "CompanySource", targetId: source.id, detailJson: { from, to, closed: diff.closedIds.length } },
    });
  }
  return {
    outcome: "OK",
    newCount: diff.newIds.length,
    closedCount: diff.closedIds.length,
    jobCount: to,
    complete: result.complete,
    httpStatus: 200,
    durationMs: Date.now() - started,
    matchPostingIds: [...diff.newIds, ...diff.changedIds],
  };
}
