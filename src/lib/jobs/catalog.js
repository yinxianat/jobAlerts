/**
 * Work item types (plan §19.1). Owner: Backend-Platform (orchestrator decision on GAP-1,
 * 2026-11-29). Priority 1 = a user is waiting, 9 = background. Timeouts come from the single
 * timeout table in src/lib/timeouts.js, so the nesting test covers them.
 * Add a type here, and its timeout to WORK_TIMEOUT_MS, before enqueueing it.
 */
import { WORK_TIMEOUT_MS, WORK_TIMEOUT_DEFAULT_MS } from "../timeouts.js";
// Priorities have one source, the shared catalog (ENG-R1-10).
import { PRIORITY } from "../catalog/index.js";

const def = (type, priority, maxAttempts) => Object.freeze({ type, priority, maxAttempts, timeoutMs: WORK_TIMEOUT_MS[type] ?? WORK_TIMEOUT_DEFAULT_MS });

/** @type {Readonly<Record<string, {type:string, priority:number, maxAttempts:number, timeoutMs:number}>>} */
export const WORK_TYPES = Object.freeze({
  "source.check": def("source.check", PRIORITY.CHECK_SCHEDULED, 2), // manual runs enqueue with PRIORITY.CHECK_MANUAL
  "source.probe": def("source.probe", PRIORITY.PROBE, 1),
  "match.posting": def("match.posting", PRIORITY.MATCH, 3),
  "match.watch": def("match.watch", PRIORITY.MATCH_WATCH, 3),
  "match.rescore": def("match.rescore", PRIORITY.MATCH, 3),
  "maintenance.purge": def("maintenance.purge", PRIORITY.PURGE, 1),
});

/** Defaults for a type not in the catalog. */
export const DEFAULT_WORK_TYPE = Object.freeze({ priority: 5, maxAttempts: 3, timeoutMs: WORK_TIMEOUT_DEFAULT_MS });

/**
 * @param {string} type
 * @returns {{priority:number, maxAttempts:number, timeoutMs:number}}
 */
export function workType(type) {
  return WORK_TYPES[type] ?? DEFAULT_WORK_TYPE;
}
