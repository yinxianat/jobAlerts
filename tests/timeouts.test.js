// The timeout table is strictly nested (Brief v1 change 31, AHA rule 4).
import { describe, it, expect } from "vitest";
import * as t from "#lib/timeouts.js";
import { POOL_OPTIONS } from "#lib/db.js";

describe("timeouts nest", () => {
  it("fetch < source.check < stale lock; probe fits its slot", () => {
    expect(t.FETCH_MS).toBeLessThan(t.workTimeoutMs("source.check"));
    expect(t.workTimeoutMs("source.check")).toBeLessThan(t.staleLockMs("source.check"));
    expect(t.FETCH_MS).toBeLessThan(t.workTimeoutMs("source.probe"));
    for (const type of Object.keys(t.WORK_TIMEOUT_MS)) expect(t.staleLockMs(type)).toBeGreaterThanOrEqual(t.shortestStaleLockMs());
  });

  it("AI attempts × (retries+1) + backoff fit inside the enclosing deadline", () => {
    for (const [tier, deadline] of [["fast", t.workTimeoutMs("match.posting")], ["strong", t.ASSISTANT_TOTAL_MS], ["strong", 150_000]]) {
      const retries = t.aiRetriesFor(tier, deadline);
      expect(t.AI_ATTEMPT_MS[tier] * (retries + 1) + t.AI_RETRY_BACKOFF_MS * retries).toBeLessThanOrEqual(deadline);
    }
    expect(t.aiRetriesFor("strong", 100_000)).toBe(0);
    expect(t.aiRetriesFor("fast", 300_000)).toBe(t.AI_MAX_RETRIES);
  });

  it("assistant total < client abort; first event < total; ping < first event", () => {
    expect(t.ASSISTANT_TOTAL_MS).toBeLessThan(t.ASSISTANT_CLIENT_ABORT_MS);
    expect(t.ASSISTANT_FIRST_EVENT_MS).toBeLessThan(t.ASSISTANT_TOTAL_MS);
    expect(t.SSE_PING_MS).toBeLessThan(t.ASSISTANT_FIRST_EVENT_MS);
  });

  it("worker: heartbeat < stale threshold; shutdown wait < drain; db statement < query", () => {
    expect(t.WORKER_HEARTBEAT_MS * 2).toBeLessThan(t.HEARTBEAT_STALE_MS);
    expect(t.WORKER_SHUTDOWN_WAIT_MS).toBeLessThan(t.WORKER_DRAIN_MS);
    expect(POOL_OPTIONS.statement_timeout).toBeLessThan(POOL_OPTIONS.query_timeout);
    expect(t.HEALTH_DB_PROBE_MS).toBeLessThan(t.DB_STATEMENT_MS);
  });

  it("SMTP per-address slice fits the connection budget (Leeway rule 58)", () => {
    expect(t.SMTP_PER_ADDRESS_CONNECT_MS * 2).toBeLessThanOrEqual(t.SMTP_CONNECTION_MS);
  });
});

describe("round-2 centralised values (ENG-R1-8, ENG-R1-9, R2-25)", () => {
  it("one more page plus the diff transaction fit inside source.check; statements fit inside a transaction", () => {
    expect(t.CHECK_PAGE_RESERVE_MS).toBeGreaterThan(t.FETCH_MS);
    expect(t.FETCH_MS + t.TX_TIMEOUT_MS).toBeLessThan(t.workTimeoutMs("source.check"));
    expect(t.DB_STATEMENT_MS).toBeLessThan(t.TX_TIMEOUT_MS);
    expect(t.USER_WORK_TX.timeout).toBeLessThanOrEqual(t.TX_TIMEOUT_MS);
    expect(t.DNS_MS).toBeLessThan(t.FETCH_MS);
    expect(t.CANCEL_POLL_MS).toBeLessThan(t.workTimeoutMs("source.probe"));
    expect(t.RUN_STALL_MS).toBeGreaterThan(t.staleLockMs("source.check"));
    expect(POOL_OPTIONS.idleTimeoutMillis).toBe(t.DB_IDLE_MS);
    expect(POOL_OPTIONS.options).toBe("-c TimeZone=UTC");
  });
});

describe("R3-9 ENG-R2L-4 the page reserve covers a whole diff", () => {
  it("one more page plus a full diff transaction, and still less than the check's deadline", () => {
    expect(t.CHECK_PAGE_RESERVE_MS).toBeGreaterThanOrEqual(t.FETCH_MS + t.TX_TIMEOUT_MS);
    expect(t.CHECK_PAGE_RESERVE_MS).toBeLessThan(t.workTimeoutMs("source.check"));
  });
});
