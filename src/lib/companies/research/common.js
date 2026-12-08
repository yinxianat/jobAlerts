/**
 * Shared plumbing for the three research items (F1 search, F2 facts, F3 relink):
 * - the time plan (V1-26, ENG-P2-9): gather ≤ 110 s, extract ≤ 45 s, probes ≤ 30 s (≤ 8, 4 at a time),
 *   verify/store ≤ 10 s, all inside the item's 210 s deadline. The time left is checked before any
 *   `ai_busy` back-off (Platform risk 6). Research items run once (`maxAttempts: 1`).
 * - AI errors → the WorkError the item fails with (no raw AI text ever reaches the client).
 * - search probes: at most RESEARCH_MAX_PROBES per item, counted toward the caller's probe quota
 *   (20/h, 100/day), each stored **unmodified** as a DONE `source.probe` item owned by the caller, so
 *   the existing add/replace paths (`loadProbeForUser` → `getForUser`) accept it (SEC-P2-13).
 * - DB-counted per-user rate limits for the research routes (survive restarts, like the probe limit).
 */
import { adminBurst, limitsApplyFor } from "../../auth/limit-policy.js";
import prisma from "../../db.js";
import { WorkError, enqueue, withUserWorkLock } from "../../jobs/queue.js";
import { WORK_TYPES } from "../../catalog/index.js";
import { FeatureError } from "../../catalog/error-codes.js";
import { PROBES_PER_DAY, PROBES_PER_HOUR } from "../../limits.js";
import { RESEARCH_EXTRACT_MS, RESEARCH_GATHER_MS, RESEARCH_MAX_PROBES, RESEARCH_PROBE_CONCURRENCY, RESEARCH_PROBE_MS, RESEARCH_VERIFY_MS } from "../../timeouts.js";
import { checkResearchBudget, runExtract, runResearch } from "../../ai/research.js";
import { AI_BUSY_BACKOFF_MS, AI_BUSY_MAX_ATTEMPTS } from "../../ai/research-limits.js";
import { AiError } from "../../ai/errors.js";
import { probeSource } from "../../sources/probe.js";

const HOUR = 3_600_000;

/** Research routes: 10 per hour per user, per feature (P2-4 F1/F3). */
export const RESEARCH_PER_HOUR = 10;

/**
 * Milliseconds to keep free after the gather for extract, probes and verify/store.
 * @param {{probes?:boolean}} [options]
 * @returns {number}
 */
export function afterGatherMs({ probes = true } = {}) {
  return RESEARCH_EXTRACT_MS + (probes ? RESEARCH_PROBE_MS : 0) + RESEARCH_VERIFY_MS;
}

/**
 * The gather's deadline inside an item deadline.
 * @param {number} itemDeadlineAt epoch ms
 * @param {{probes?:boolean, now?:number}} [options]
 * @returns {number}
 */
export function gatherDeadline(itemDeadlineAt, { probes = true, now = Date.now() } = {}) {
  return Math.min(itemDeadlineAt - afterGatherMs({ probes }), now + RESEARCH_GATHER_MS);
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("aborted"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(signal.reason ?? new Error("aborted"));
    }, { once: true });
  });
}

/**
 * Run an AI call, backing off on `ai_busy` (30 s, at most 3 attempts) only while the back-off plus
 * `neededMs` still fits before `deadlineAt` (Platform risk 6).
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{deadlineAt:number, neededMs:number, signal?:AbortSignal, backoffMs?:number}} options
 * @returns {Promise<T>}
 */
export async function withBusyBackoff(fn, { deadlineAt, neededMs, signal, backoffMs = AI_BUSY_BACKOFF_MS }) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      const busy = err instanceof AiError && err.code === "ai_busy";
      if (!busy || attempt >= AI_BUSY_MAX_ATTEMPTS || Date.now() + backoffMs + neededMs > deadlineAt) throw err;
      await sleep(backoffMs, signal);
    }
  }
}

/**
 * Map an AI failure to the WorkError the research item fails with. Other errors pass through.
 * @param {unknown} err
 * @returns {unknown}
 */
export function toWorkError(err) {
  if (!(err instanceof AiError)) return err;
  if (err.code === "ai_budget_reached") return new WorkError("research_unavailable", "You've used today's AI allowance, so research couldn't run. It resets at midnight Pacific.");
  if (err.code === "ai_busy") return new WorkError("ai_busy", "Another AI request of yours is still running. Try again in a minute.");
  if (err.kind === "REFUSAL") return new WorkError("ai_refused", "The AI declined this search. Try a different name.");
  if (err.code === "research_incomplete") return new WorkError("research_incomplete", "The search didn't finish. Try again in a minute.");
  if (err.kind === "INVALID_OUTPUT") return new WorkError("invalid_output", "We couldn't produce a usable result. Try again.");
  return new WorkError("ai_unavailable", "The AI service isn't available right now. Try again in a few minutes.");
}

/**
 * The run-time budget gate (V1-20): the payer must still afford one gather + one extract.
 * @param {string} userId
 * @param {string} feature
 * @returns {Promise<void>}
 * @throws {WorkError} research_unavailable
 */
export async function assertBudgetAtRun(userId, feature) {
  const b = await checkResearchBudget(userId, feature);
  if (!b.allowed) throw new WorkError("research_unavailable", "You've used today's AI allowance, so research couldn't run. It resets at midnight Pacific.");
}

/**
 * The enqueue-time budget gate (V1-20).
 * @param {string} userId
 * @param {string} feature
 * @returns {Promise<void>}
 * @throws {FeatureError} 403 research_unavailable (with retryAfter)
 */
export async function assertBudgetAtEnqueue(userId, feature) {
  const b = await checkResearchBudget(userId, feature);
  if (!b.allowed) throw new FeatureError(403, "research_unavailable", undefined, { retryAfter: b.retryAfter, neededCents: b.neededCents, remainingCents: b.remainingCents });
}

/**
 * Gather then extract, with the time plan and the `ai_busy` back-off.
 * @param {{feature:string, userId:string, schema:object, system:string, gatherInstructions:string, extractInstructions:string,
 *   fields:object, deadlineAt:number, signal?:AbortSignal, subjectId?:string|null, probes?:boolean,
 *   extraDocuments?:Array<{label:string, text:string}>, progress?:Function}} input
 * @returns {Promise<{research:object, json:object}>}
 */
export async function gatherAndExtract(input) {
  const { feature, userId, schema, fields, deadlineAt, signal, subjectId = null, probes = true, progress } = input;
  const after = afterGatherMs({ probes });
  await progress?.({ stage: "gather" });
  const research = await withBusyBackoff(
    () => runResearch({ feature, userId, system: input.system, instructions: input.gatherInstructions, fields, deadlineAt: gatherDeadline(deadlineAt, { probes }), signal, subjectId }),
    { deadlineAt, neededMs: after + 20_000, signal }
  );
  await progress?.({ stage: "extract" });
  const documents = research.sources.filter((s) => s.quotable && typeof s.fetchedText === "string").map((s) => ({ label: s.url, text: s.fetchedText }));
  const extractDeadline = deadlineAt - (after - RESEARCH_EXTRACT_MS);
  const extract = await withBusyBackoff(
    () => runExtract({ feature, userId, schema, system: input.system, instructions: input.extractInstructions, fields, documents: [...documents, ...(input.extraDocuments ?? [])], deadlineAt: extractDeadline, signal, subjectId }),
    { deadlineAt: extractDeadline, neededMs: 15_000, signal }
  );
  return { research, json: extract.json };
}

/**
 * How many probes the caller may still start (quota 20/h, 100/day), capped at `wanted`.
 * @param {object} db
 * @param {string} userId
 * @param {number} wanted
 * @returns {Promise<number>}
 */
export async function probeAllowance(db, userId, wanted) {
  if (!(await limitsApplyFor(db, userId))) return Math.max(0, Math.min(wanted, RESEARCH_MAX_PROBES)); // admins: no quota; the per-search cap stays
  const now = Date.now();
  const count = (ms) => db.workItem.count({ where: { type: WORK_TYPES.SOURCE_PROBE, requestedById: userId, createdAt: { gte: new Date(now - ms) } } });
  const hour = PROBES_PER_HOUR - (await count(HOUR));
  const day = PROBES_PER_DAY - (await count(24 * HOUR));
  return Math.max(0, Math.min(wanted, RESEARCH_MAX_PROBES, hour, day));
}

/**
 * Probe URLs for a research item: reserve quota slots (as DONE source.probe rows owned by the caller,
 * created under the per-user work lock so parallel searches can't overshoot), run `probeSource` with
 * concurrency 4 inside a 30 s budget, then store each probe's result **unmodified**. A probe that
 * didn't finish in time is marked FAILED (it still counted toward the quota).
 * @param {{userId:string, urls:string[], via:string, parentId:string, signal?:AbortSignal, deadlineAt:number, probe?:Function}} input
 * @returns {Promise<Array<{url:string, result:object|null, probeWorkItemId:string|null, skipped:null|"probe_quota"|"probe_timeout"}>>}
 */
export async function probeAndStore({ userId, urls, via, parentId, signal, deadlineAt, probe = probeSource }) {
  const list = [...new Set(urls)].slice(0, RESEARCH_MAX_PROBES);
  if (list.length === 0) return [];
  const ids = await withUserWorkLock(userId, async (tx) => {
    const n = await probeAllowance(tx, userId, list.length);
    const out = [];
    for (const url of list.slice(0, n)) {
      const row = await tx.workItem.create({ data: { type: WORK_TYPES.SOURCE_PROBE, payload: { url, via, parentId }, status: "DONE", attempts: 1, maxAttempts: 1, requestedById: userId, finishedAt: new Date() }, select: { id: true } });
      out.push(row.id);
    }
    return out;
  });
  const controller = new AbortController();
  const budgetMs = Math.max(1, Math.min(RESEARCH_PROBE_MS, deadlineAt - Date.now() - RESEARCH_VERIFY_MS));
  const timer = setTimeout(() => controller.abort(new Error("probe_budget")), budgetMs);
  const onAbort = () => controller.abort(signal.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  const results = list.map((url, i) => ({ url, result: null, probeWorkItemId: ids[i] ?? null, skipped: i < ids.length ? null : "probe_quota" }));
  let next = 0;
  const workerFn = async () => {
    while (next < ids.length) {
      const i = next++;
      if (controller.signal.aborted) break;
      try {
        const r = await Promise.race([
          probe(results[i].url, { signal: controller.signal }),
          new Promise((_, reject) => controller.signal.addEventListener("abort", () => reject(new Error("probe_budget")), { once: true })),
        ]);
        results[i].result = r;
      } catch {
        results[i].result = null;
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(RESEARCH_PROBE_CONCURRENCY, ids.length) }, workerFn));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
  for (const r of results) {
    if (!r.probeWorkItemId) continue;
    if (r.result && typeof r.result === "object") {
      await prisma.workItem.update({ where: { id: r.probeWorkItemId }, data: { resultJson: r.result } });
    } else {
      r.skipped = "probe_timeout";
      await prisma.workItem.update({ where: { id: r.probeWorkItemId }, data: { status: "FAILED", errorCode: "work_timeout", errorMessage: "We couldn't finish checking this page in time." } });
      r.probeWorkItemId = null;
    }
  }
  return results;
}

/**
 * Enqueue a user-requested research item under the per-user work lock, after the DB-counted
 * 10/hour limit for its type (the cap and the insert can't race).
 * @param {{type:string, userId:string, payload:object, dedupeKey:string, priority:number, perHour?:number}} input
 * @returns {Promise<{id:string, deduped:boolean}>}
 * @throws {FeatureError} 429 rate_limited; WorkError too_many_active_work
 */
export async function enqueueRateLimited({ type, userId, payload, dedupeKey, priority, perHour = RESEARCH_PER_HOUR }) {
  const out = await withUserWorkLock(userId, async (tx) => {
    const active = await tx.workItem.findFirst({ where: { dedupeKey, status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true } });
    if (active) return { id: active.id, deduped: true };
    if (!(await limitsApplyFor(tx, userId))) {
      // Admins: no hourly research limit, only the burst rail (limit-policy.js).
      const burst = adminBurst(userId);
      if (!burst.allowed) return { wait: burst.retryAfter };
      return enqueue(type, payload, { dedupeKey, requestedById: userId, priority, tx });
    }
    const since = new Date(Date.now() - HOUR);
    const recent = await tx.workItem.findMany({ where: { type, requestedById: userId, createdAt: { gte: since } }, select: { createdAt: true }, orderBy: { createdAt: "asc" }, take: perHour });
    if (recent.length >= perHour) return { wait: Math.max(60, Math.ceil((recent[0].createdAt.getTime() + HOUR - Date.now()) / 1000)) };
    return enqueue(type, payload, { dedupeKey, requestedById: userId, priority, tx });
  });
  if (out.wait) throw new FeatureError(429, "rate_limited", `You can run ${RESEARCH_PER_HOUR} of these an hour. Try again in ${Math.ceil(out.wait / 60)} minutes.`, { retryAfter: out.wait });
  return out;
}
