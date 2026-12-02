// Unit tests for src/lib/client/poll.js (no DB, no timers: sleep is injected).
import { describe, expect, it, vi } from "vitest";
import { poll, pollWork, pollCheckRun, cancelWork, POLL_INTERVAL_MS } from "../src/lib/client/poll.js";
import { ApiError } from "../src/lib/client/api.js";

const noSleep = vi.fn(async () => {});

describe("poll", () => {
  it("polls every 2 s by default", () => {
    expect(POLL_INTERVAL_MS).toBe(2000);
  });

  it("polls a work item until DONE and reports each update", async () => {
    const seq = [{ status: "QUEUED" }, { status: "RUNNING", progress: { step: 1, total: 2 } }, { status: "DONE", result: { ok: true } }];
    const fetcher = vi.fn(async () => seq.shift());
    const onUpdate = vi.fn();
    const sleep = vi.fn(async () => {});
    const final = await pollWork("w1", { fetcher, onUpdate, sleepFn: sleep });
    expect(final).toEqual({ status: "DONE", result: { ok: true } });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[0][0]).toBe("/api/work/w1");
    expect(onUpdate).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep.mock.calls[0][0]).toBe(2000);
  });

  it("stops on FAILED and CANCELLED", async () => {
    expect((await pollWork("w", { fetcher: async () => ({ status: "FAILED", error: { code: "url_blocked", message: "x" } }), sleepFn: noSleep })).status).toBe("FAILED");
    expect((await pollWork("w", { fetcher: async () => ({ status: "CANCELLED" }), sleepFn: noSleep })).status).toBe("CANCELLED");
  });

  it("encodes the id in the path", async () => {
    const fetcher = vi.fn(async () => ({ status: "DONE" }));
    await pollWork("a/b?c", { fetcher, sleepFn: noSleep });
    expect(fetcher.mock.calls[0][0]).toBe("/api/work/a%2Fb%3Fc");
  });

  it("retries transient errors, then gives up after maxErrors", async () => {
    let n = 0;
    const fetchOnce = async () => {
      n++;
      if (n < 3) throw new ApiError({ code: "offline" });
      return { status: "DONE" };
    };
    expect(await poll(fetchOnce, { isDone: (v) => v.status === "DONE", sleepFn: noSleep })).toEqual({ status: "DONE" });
    const always = async () => {
      throw new ApiError({ code: "server_error", status: 500 });
    };
    await expect(poll(always, { isDone: () => false, sleepFn: noSleep, maxErrors: 3 })).rejects.toMatchObject({ code: "server_error" });
  });

  it("throws a non-transient error at once", async () => {
    const fetchOnce = vi.fn(async () => {
      throw new ApiError({ code: "not_found", status: 404 });
    });
    await expect(poll(fetchOnce, { isDone: () => false, sleepFn: noSleep })).rejects.toMatchObject({ code: "not_found" });
    expect(fetchOnce).toHaveBeenCalledTimes(1);
  });

  it("stops when aborted", async () => {
    const c = new AbortController();
    c.abort();
    await expect(poll(async () => ({}), { isDone: () => false, signal: c.signal, sleepFn: noSleep })).rejects.toMatchObject({ code: "aborted" });
  });

  it("waits for a check run's matching to finish before reporting it done", async () => {
    const seq = [
      { status: "RUNNING", sourcesDone: 1, sourcesTotal: 2 },
      { status: "DONE", matching: "pending", myNewMatches: 0 },
      { status: "DONE", matching: "done", myNewMatches: 3 },
    ];
    const fetcher = vi.fn(async () => seq.shift());
    const final = await pollCheckRun("r1", { fetcher, sleepFn: noSleep });
    expect(final.myNewMatches).toBe(3);
    expect(fetcher.mock.calls[0][0]).toBe("/api/check-runs/r1");
  });

  it("treats a FAILED run as final even while matching is pending", async () => {
    const final = await pollCheckRun("r", { fetcher: async () => ({ status: "FAILED", matching: "pending" }), sleepFn: noSleep });
    expect(final.status).toBe("FAILED");
  });

  it("cancelWork posts to the cancel route and never throws", async () => {
    const ok = vi.fn(async () => ({}));
    expect(await cancelWork("w1", { fetcher: ok })).toBe(true);
    expect(ok).toHaveBeenCalledWith("/api/work/w1/cancel", { method: "POST", body: {} });
    expect(await cancelWork("w1", { fetcher: async () => { throw new ApiError({ code: "not_found" }); } })).toBe(false);
  });
});
