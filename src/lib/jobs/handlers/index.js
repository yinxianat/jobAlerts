/**
 * Work handlers for Platform's worker loop (TEAM-BRIEF "Integration contracts"):
 * `fn(item, {signal, workerId, progress, deadlineAt}) -> Promise<resultJson>`; an expected
 * failure throws `WorkError` from src/lib/jobs/queue.js.
 */
import { recordTerminalFailure, sourceCheckHandler } from "./source-check.js";
import { sourceProbeHandler } from "./source-probe.js";
import { matchPostingHandler, matchRescoreHandler, matchWatchHandler } from "./match.js";
import { purgeHandler } from "./purge.js";

/** Handler per work type. */
export const HANDLERS = Object.freeze({
  "source.check": sourceCheckHandler,
  "source.probe": sourceProbeHandler,
  "match.posting": matchPostingHandler,
  "match.watch": matchWatchHandler,
  "match.rescore": matchRescoreHandler,
  "maintenance.purge": purgeHandler,
});

/**
 * Hooks the queue calls when an item of this type ends FAILED (final attempt, timeout, or stale
 * lock), with `(item, {code, message})` (R2-5). A hook must be idempotent and never throw upward.
 */
export const TERMINAL_FAILURE_HOOKS = Object.freeze({
  "source.check": recordTerminalFailure,
});
