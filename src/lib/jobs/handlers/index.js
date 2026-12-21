/**
 * Work handlers for Platform's worker loop (TEAM-BRIEF "Integration contracts"):
 * `fn(item, {signal, workerId, progress, deadlineAt}) -> Promise<resultJson>`; an expected
 * failure throws `WorkError` from src/lib/jobs/queue.js.
 */
import { recordTerminalFailure, sourceCheckHandler } from "./source-check.js";
import { sourceProbeHandler } from "./source-probe.js";
import { matchPostingHandler, matchRescoreHandler, matchWatchHandler } from "./match.js";
import { purgeHandler } from "./purge.js";
import { matchAiHandler } from "./match-ai.js";
import { companySearchHandler } from "./company-search.js";
import { companyFactsHandler } from "./company-facts.js";
import { sourceRelinkHandler } from "./source-relink.js";
import { feedGenerateHandler } from "./feed-generate.js";
import { mallAvatarsHandler } from "./mall-avatars.js";
import { mallPrepHandler } from "./mall-prep.js";
import { mallTalkHandler } from "./mall-talk.js";
import { setDoneHooks } from "../queue.js";
import { finishRunsForItem } from "../../sources/runs.js";

/** Handler per work type. */
export const HANDLERS = Object.freeze({
  "source.check": sourceCheckHandler,
  "source.probe": sourceProbeHandler,
  "match.posting": matchPostingHandler,
  "match.watch": matchWatchHandler,
  "match.rescore": matchRescoreHandler,
  "maintenance.purge": purgeHandler,
  // F6 (V1-25, Backend-Sources): never linked to runs, so no done/terminal hooks.
  "match.ai": matchAiHandler,
  "company.search": companySearchHandler, // F1 (Backend-Research)
  "company.facts": companyFactsHandler, // F2 (Backend-Research)
  "source.relink": sourceRelinkHandler, // F3 (Backend-Research)
  "feed.generate": feedGenerateHandler, // Daily Questions (DQ-2, Builder-Feed)
  "mall.avatars": mallAvatarsHandler, // Skill Mall sample stories (2026-12-16)
  "mall.prep": mallPrepHandler, // Skill Mall job prep (2026-12-18)
  "mall.talk": mallTalkHandler, // Skill Mall daily talk (2026-12-21)
});

/**
 * Hooks the queue calls when an item of this type ends FAILED (final attempt, timeout, or stale
 * lock), with `(item, {code, message})` (R2-5). A hook must be idempotent and never throw upward.
 */
export const TERMINAL_FAILURE_HOOKS = Object.freeze({
  "source.check": recordTerminalFailure,
  // A match item that fails for good no longer holds its runs (S-1, ENG-P2-3).
  "match.posting": finishRunsForItem,
  "match.watch": finishRunsForItem,
  "match.rescore": finishRunsForItem,
});

/**
 * Hooks the queue's `complete()` runs after an item's DONE write commits, with `(item)` (S-1,
 * ENG-P2-3: the worker's `onDone`). Each re-evaluates the runs the item belongs to, so a handler
 * never has to exclude its own still-RUNNING item. Must be idempotent.
 */
export const DONE_HOOKS = Object.freeze({
  "source.check": finishRunsForItem,
  "match.posting": finishRunsForItem,
  "match.watch": finishRunsForItem,
  "match.rescore": finishRunsForItem,
});

setDoneHooks(DONE_HOOKS);
