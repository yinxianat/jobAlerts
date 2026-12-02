/**
 * Polling for queued work (Brief decision 15: clients poll every 2 s).
 * `poll` is generic; `pollWork` and `pollCheckRun` know the two contracts:
 *   GET /api/work/:id      → {status, progress?, result?, error?:{code,message}}
 *   GET /api/check-runs/:id → {status, sourcesTotal, sourcesDone, …, matching, myNewMatches}
 */
import { api, ApiError } from "./api.js";

export const POLL_INTERVAL_MS = 2000;

/** WorkItem statuses after which nothing changes. */
export const WORK_FINAL = ["DONE", "FAILED", "CANCELLED"];
/** CheckRun statuses after which the source counts stop moving. */
export const RUN_FINAL = ["DONE", "PARTIAL", "FAILED"];

/**
 * R2-5: a check-run poll gives up after 10 minutes and the UI says "This
 * check is taking much longer than usual. [Check now]" instead of spinning.
 */
export const RUN_POLL_CEILING_MS = 10 * 60 * 1000;
/** RunBanner adds "Taking longer than usual." after 2 minutes (plan §10.2). */
export const RUN_SLOW_AFTER_MS = 2 * 60 * 1000;

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ApiError({ code: "aborted", message: "Cancelled." }));
    const t = setTimeout(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(t);
      reject(new ApiError({ code: "aborted", message: "Cancelled." }));
    }
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

/**
 * Call `fetchOnce` every `intervalMs` until `isDone(value)` is true.
 * A transient failure (offline, timeout, 5xx) is retried up to `maxErrors`
 * times in a row before it is thrown; any other error is thrown at once.
 * @template T
 * @param {(signal?:AbortSignal) => Promise<T>} fetchOnce
 * With `ceilingMs`, it throws `poll_ceiling` once that much time has passed
 * (measured with `clock`), so a stuck job never spins forever; with
 * `isStuck`, it throws `poll_stalled` as soon as the server reports a stall.
 * @param {{isDone:(v:T) => boolean, isStuck?:(v:T) => boolean, onUpdate?:(v:T) => void, intervalMs?:number, signal?:AbortSignal, maxErrors?:number, ceilingMs?:number, clock?:() => number, sleepFn?:(ms:number, signal?:AbortSignal) => Promise<void>}} options
 * @returns {Promise<T>} the first value for which isDone is true
 */
export async function poll(fetchOnce, { isDone, isStuck, onUpdate, intervalMs = POLL_INTERVAL_MS, signal, maxErrors = 5, ceilingMs = 0, clock = Date.now, sleepFn = sleep }) {
  let errors = 0;
  const startedAt = clock();
  let last;
  for (;;) {
    if (signal?.aborted) throw new ApiError({ code: "aborted", message: "Cancelled." });
    if (ceilingMs && clock() - startedAt >= ceilingMs) throw new ApiError({ code: "poll_ceiling", message: "This is taking much longer than usual.", data: { last } });
    try {
      const value = await fetchOnce(signal);
      errors = 0;
      last = value;
      onUpdate?.(value);
      if (isDone(value)) return value;
      if (isStuck?.(value)) throw new ApiError({ code: "poll_stalled", message: "This check is taking much longer than usual.", data: { last: value } });
    } catch (err) {
      if (err instanceof ApiError && err.code === "poll_stalled") throw err;
      const transient = err instanceof ApiError && (err.code === "offline" || err.code === "timeout" || err.status >= 500);
      if (!transient || ++errors >= maxErrors) throw err;
    }
    await sleepFn(intervalMs, signal);
  }
}

/**
 * Poll a work item until it is DONE, FAILED or CANCELLED.
 * @param {string} id
 * @param {{onUpdate?:(w:any) => void, signal?:AbortSignal, intervalMs?:number, fetcher?:typeof api, sleepFn?:any}} [options]
 * @returns {Promise<{status:string, progress?:any, result?:any, error?:{code:string,message:string}}>}
 */
export function pollWork(id, { onUpdate, signal, intervalMs, fetcher = api, sleepFn } = {}) {
  return poll((s) => fetcher(`/api/work/${encodeURIComponent(id)}`, { signal: s }), {
    isDone: (w) => WORK_FINAL.includes(w?.status),
    onUpdate,
    signal,
    intervalMs,
    sleepFn,
  });
}

/**
 * Poll a check run until its status is final **and** matching is done
 * (Brief v1 change 30: a run is DONE only after its match.* items finish;
 * `matching` is checked too in case a server reports them separately).
 * @param {string} id
 * Stops with `poll_stalled` when the server marks the run `stalled` (R2-5)
 * and with `poll_ceiling` after `ceilingMs` (default 10 minutes).
 * @param {{onUpdate?:(r:any) => void, signal?:AbortSignal, intervalMs?:number, fetcher?:typeof api, sleepFn?:any, ceilingMs?:number, clock?:() => number}} [options]
 */
export function pollCheckRun(id, { onUpdate, signal, intervalMs, fetcher = api, sleepFn, ceilingMs = RUN_POLL_CEILING_MS, clock } = {}) {
  return poll((s) => fetcher(`/api/check-runs/${encodeURIComponent(id)}`, { signal: s }), {
    isDone: (r) => RUN_FINAL.includes(r?.status) && (r?.matching == null || r.matching === "done" || r.status === "FAILED"),
    isStuck: (r) => r?.stalled === true,
    onUpdate,
    signal,
    intervalMs,
    sleepFn,
    ceilingMs,
    clock,
  });
}

/**
 * Ask the server to cancel a work item. Never throws: the poller reports
 * the final state either way.
 * @param {string} id
 * @param {{fetcher?:typeof api}} [options]
 * @returns {Promise<boolean>} whether the cancel request was accepted
 */
export async function cancelWork(id, { fetcher = api } = {}) {
  try {
    await fetcher(`/api/work/${encodeURIComponent(id)}/cancel`, { method: "POST", body: {} });
    return true;
  } catch {
    return false;
  }
}
