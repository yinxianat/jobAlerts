/**
 * The only place timeouts are defined (plan §20.4 as amended by Brief v1 change 31, ENG-9).
 * Pure: no imports, safe for every module and for client code. `tests/timeouts.test.js`
 * asserts the nesting, so a value changed here that breaks a layer above fails the suite
 * (AHA rule 4: two layers with the same timeout make failover unreachable).
 */

export const SECOND = 1000;

/** Postgres pool (also mirrored by src/lib/db.js POOL_OPTIONS). */
export const DB_CONNECT_MS = 5 * SECOND;
export const DB_STATEMENT_MS = 10 * SECOND;
export const DB_QUERY_MS = 12 * SECOND;
export const HEALTH_DB_PROBE_MS = 3 * SECOND;

/** Idle pooled connections are closed after this. */
export const DB_IDLE_MS = 30 * SECOND;

/**
 * Interactive transactions (ENG-R1-9). RUN_TX: run creation, diff writes, source and company
 * changes. USER_WORK_TX: the per-user cap check + enqueue under an advisory lock.
 */
export const TX_MAX_WAIT_MS = 5 * SECOND;
export const TX_TIMEOUT_MS = 30 * SECOND;
export const RUN_TX = Object.freeze({ maxWait: TX_MAX_WAIT_MS, timeout: TX_TIMEOUT_MS });
export const USER_WORK_TX = Object.freeze({ maxWait: TX_MAX_WAIT_MS, timeout: 10 * SECOND });

/** One outbound HTTP request (adapters, probe); DNS is inside this deadline. */
export const FETCH_MS = 10 * SECOND;
/** DNS resolution, inside FETCH_MS. */
export const DNS_MS = 2 * SECOND;
/** A 429/503 Retry-After at or under this is waited out once inside the fetch deadline. */
export const SHORT_RETRY_AFTER_MS = 3 * SECOND;
/** Longest per-host cooldown a Retry-After can impose. */
export const MAX_HOST_COOLDOWN_MS = 60 * SECOND;
/**
 * Adapters stop paging and return complete:false when less than this is left before the
 * item's deadline (ENG-R1-8): one more page fetch plus the diff transaction that follows.
 */
export const CHECK_PAGE_RESERVE_MS = FETCH_MS + TX_TIMEOUT_MS; // the full transaction time (ENG-R2L-4)
/** Per-host politeness gaps. */
export const HOST_GAP_HTML_MS = 1 * SECOND;
export const HOST_GAP_ATS_API_MS = 250;
/** Pages one adapter run may fetch before returning complete:false. */
export const PAGE_BUDGET = 20;

/** Work item deadlines, counted from claim and including politeness waits (plan §19.1). */
export const WORK_TIMEOUT_MS = Object.freeze({
  "source.check": 60 * SECOND,
  "source.probe": 30 * SECOND,
  "match.posting": 30 * SECOND,
  "match.watch": 30 * SECOND,
  "match.rescore": 30 * SECOND,
  "maintenance.purge": 600 * SECOND,
  // Phase 2 (V1-26, ENG-P2-9): gather + extract + probes + verify must fit inside these.
  "company.search": 210 * SECOND,
  "company.facts": 210 * SECOND,
  "source.relink": 210 * SECOND,
  "match.ai": 120 * SECOND,
  "feed.generate": 120 * SECOND, // DQ-2
  "mall.avatars": 300 * SECOND, // Skill Mall sample stories: 3 people × 5 stories, strong tier
  "mall.prep": 330 * SECOND, // Skill Mall job prep: questions, then 3 candidates in parallel, strong tier
  "mall.talk": 200 * SECOND, // Skill Mall daily talk: one round, one strong call
});
/** Phase 2 research sub-budgets (V1-26); their sum must stay under each research item's timeout. */
export const RESEARCH_GATHER_MS = 110 * SECOND;
export const RESEARCH_EXTRACT_MS = 45 * SECOND;
export const RESEARCH_PROBE_MS = 30 * SECOND;
export const RESEARCH_VERIFY_MS = 10 * SECOND;
/** At most this many hiring-page probes per research item, run this many at a time (SEC-P2-8, ENG-P2-9). */
export const RESEARCH_MAX_PROBES = 8;
export const RESEARCH_PROBE_CONCURRENCY = 4;
/** Generic careers-page checks that need AI extraction get this handler deadline (V1-24, ENG-P2-15). */
export const GENERIC_AI_CHECK_MS = 120 * SECOND;
/** UI: show "taking longer" for research after this (V1-26). */
export const RESEARCH_SLOW_UI_MS = 90 * SECOND;
/** Default for a work type not listed above. */
export const WORK_TIMEOUT_DEFAULT_MS = 60 * SECOND;
/** A RUNNING item whose lock is older than its timeout plus this is stale (plan §19.2). */
export const STALE_LOCK_GRACE_MS = 60 * SECOND;

/**
 * @param {string} type work item type
 * @returns {number} the item's deadline in ms, from claim
 */
export function workTimeoutMs(type) {
  return WORK_TIMEOUT_MS[type] ?? WORK_TIMEOUT_DEFAULT_MS;
}

/**
 * @param {string} type
 * @returns {number} lock age after which a RUNNING item is recovered
 */
export function staleLockMs(type) {
  return workTimeoutMs(type) + STALE_LOCK_GRACE_MS;
}

/** @returns {number} the smallest stale-lock age of any work type (the recovery query's floor) */
export function shortestStaleLockMs() {
  return Math.min(WORK_TIMEOUT_DEFAULT_MS, ...Object.values(WORK_TIMEOUT_MS)) + STALE_LOCK_GRACE_MS;
}

/** Worker loop. */
export const WORKER_POLL_MS = 1 * SECOND;
/** How often a running handler's cancel flag is polled. */
export const CANCEL_POLL_MS = 5 * SECOND;
export const WORKER_HEARTBEAT_MS = 30 * SECOND;
/** Health and diagnostics call a heartbeat older than this stale (plan §21: > 3 min). */
export const HEARTBEAT_STALE_MS = 3 * 60 * SECOND;
/** SIGTERM: handlers are aborted, then the worker waits this long before exiting. */
export const WORKER_SHUTDOWN_WAIT_MS = 15 * SECOND;
/** Railway drain window for the worker service (docs/deploy.md; verify on build day). */
export const WORKER_DRAIN_MS = 30 * SECOND;
export const MIGRATION_POLL_MS = 5 * SECOND;
export const SCHEDULER_TICK_MS = 60 * SECOND;
/** A run that has had no new SourceCheck for this long while unfinished is "stalled" (R2-5). */
export const RUN_STALL_MS = 20 * 60 * SECOND;
/** The sweep finishes or repairs runs older than this (R2-5). */
export const RUN_SWEEP_AGE_MS = 30 * 60 * SECOND;
/** Retry backoff for a retryable failure: base × 2^(attempt-1), capped. */
export const RETRY_BACKOFF_BASE_MS = 30 * SECOND;
export const RETRY_BACKOFF_MAX_MS = 15 * 60 * SECOND;

/** AI: one SDK attempt per tier, and the backoff the SDK may add between retries. */
export const AI_ATTEMPT_MS = Object.freeze({ fast: 30 * SECOND, strong: 120 * SECOND });
export const AI_MAX_RETRIES = 2;
/** Upper bound on the SDK's retry sleep (it backs off ~0.5 s → 8 s). */
export const AI_RETRY_BACKOFF_MS = 8 * SECOND;

/** Assistant SSE (phase 1b). */
export const ASSISTANT_FIRST_EVENT_MS = 20 * SECOND;
export const ASSISTANT_TOTAL_MS = 180 * SECOND;
export const ASSISTANT_CLIENT_ABORT_MS = 200 * SECOND;
export const SSE_PING_MS = 10 * SECOND;

/** SMTP: AhaReading's mailer values (plan §20.4's SMTP row is replaced, Brief v1 change 31). */
export const SMTP_CONNECTION_MS = 30 * SECOND;
export const SMTP_GREETING_MS = 30 * SECOND;
export const SMTP_SOCKET_MS = 45 * SECOND;
export const SMTP_PER_ADDRESS_CONNECT_MS = 10 * SECOND;

/** Client polling of GET /api/work/:id (plan §19.4). */
export const WORK_POLL_INTERVAL_MS = 2 * SECOND;

/**
 * How many SDK retries fit in the time left (ENG-9): every attempt may use the full
 * attempt timeout, plus a backoff between attempts.
 * @param {"fast"|"strong"} tier
 * @param {number} remainingMs time left before the enclosing deadline
 * @returns {number} 0..AI_MAX_RETRIES
 */
export function aiRetriesFor(tier, remainingMs) {
  const attempt = AI_ATTEMPT_MS[tier] ?? AI_ATTEMPT_MS.strong;
  for (let retries = AI_MAX_RETRIES; retries > 0; retries -= 1) {
    if (attempt * (retries + 1) + AI_RETRY_BACKOFF_MS * retries < remainingMs) return retries;
  }
  return 0;
}
