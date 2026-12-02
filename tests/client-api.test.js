// Unit tests for src/lib/client/api.js (no DB).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, codeForStatus, isMissingRoute, resetRedirectStateForTests, toApiError } from "../src/lib/client/api.js";

function response(status, body, headers = {}) {
  const text = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => text };
}

let replace;
beforeEach(() => {
  resetRedirectStateForTests();
  replace = vi.fn();
  globalThis.window = { location: { pathname: "/jobs", search: "?tab=saved", replace }, dispatchEvent: vi.fn() };
});
afterEach(() => {
  delete globalThis.window;
  vi.unstubAllGlobals();
});

describe("api()", () => {
  it("sends same-origin JSON and parses the body", async () => {
    const fetch = vi.fn(async () => response(200, { ok: true }));
    vi.stubGlobal("fetch", fetch);
    const data = await api("/api/profile", { method: "PUT", body: { titles: ["SWE"] } });
    expect(data).toEqual({ ok: true });
    const [path, init] = fetch.mock.calls[0];
    expect(path).toBe("/api/profile");
    expect(init.method).toBe("PUT");
    expect(init.credentials).toBe("same-origin");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.body).toBe(JSON.stringify({ titles: ["SWE"] }));
  });

  it("refuses cross-origin and protocol-relative paths", async () => {
    vi.stubGlobal("fetch", vi.fn());
    await expect(api("https://evil.example/api")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(api("//evil.example/api")).rejects.toMatchObject({ code: "invalid_input" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns null for an empty 204 body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(204)));
    expect(await api("/api/client-error", { method: "POST", body: {} })).toBeNull();
  });

  it("maps the error shape {error, message, retryAfter, field} to ApiError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(400, { error: "code_invalid", message: "Wrong code", attemptsLeft: 3, field: "code" })));
    const err = await api("/api/auth/verify", { method: "POST", body: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: "code_invalid", message: "Wrong code", status: 400, field: "code" });
    expect(err.data.attemptsLeft).toBe(3);
  });

  it("reads retryAfter from the body, else the Retry-After header", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(429, { error: "rate_limited", retryAfter: 42.2 })));
    expect((await api("/api/check-runs", { method: "POST", body: {} }).catch((e) => e)).retryAfter).toBe(43);
    vi.stubGlobal("fetch", vi.fn(async () => response(429, "", { "retry-after": "90" })));
    const err = await api("/api/check-runs", { method: "POST", body: {} }).catch((e) => e);
    expect(err).toMatchObject({ code: "rate_limited", retryAfter: 90 });
  });

  it("maps a network failure to offline", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(api("/api/today")).rejects.toMatchObject({ code: "offline" });
  });

  it("maps its own timeout to timeout and a caller abort to aborted", async () => {
    vi.stubGlobal("fetch", vi.fn((_, init) => new Promise((_r, reject) => init.signal.addEventListener("abort", () => reject(Object.assign(new Error("x"), { name: "AbortError" }))))));
    await expect(api("/api/today", { timeoutMs: 5 })).rejects.toMatchObject({ code: "timeout" });
    const c = new AbortController();
    const p = api("/api/today", { signal: c.signal, timeoutMs: 0 });
    c.abort();
    await expect(p).rejects.toMatchObject({ code: "aborted" });
  });

  it("redirects a 401 to /login?next=<here>&reason=expired", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(401, { error: "unauthenticated" })));
    await expect(api("/api/jobs")).rejects.toMatchObject({ code: "unauthenticated" });
    expect(replace).toHaveBeenCalledWith("/login?next=%2Fjobs%3Ftab%3Dsaved&reason=expired");
  });

  it("does not redirect a 401 on the auth pages", async () => {
    for (const p of ["/login", "/register", "/verify", "/setup-account", "/forgot", "/reset"]) {
      resetRedirectStateForTests();
      globalThis.window.location.pathname = p;
      vi.stubGlobal("fetch", vi.fn(async () => response(401, { error: "invalid_credentials" })));
      await expect(api("/api/auth/login", { method: "POST", body: {} })).rejects.toMatchObject({ code: "invalid_credentials" });
    }
    expect(replace).not.toHaveBeenCalled();
  });

  it("does not redirect when redirectOn401 is false", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(401, { error: "unauthenticated" })));
    await expect(api("/api/auth/me", { redirectOn401: false })).rejects.toMatchObject({ status: 401 });
    expect(replace).not.toHaveBeenCalled();
  });

  it("falls back to a code from the status when the body isn't JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(502, "<html>Bad gateway</html>")));
    await expect(api("/api/today")).rejects.toMatchObject({ code: "server_error", status: 502 });
  });
});

describe("helpers", () => {
  it("codeForStatus", () => {
    expect(codeForStatus(401)).toBe("unauthenticated");
    expect(codeForStatus(403)).toBe("forbidden");
    expect(codeForStatus(404)).toBe("not_found");
    expect(codeForStatus(423)).toBe("account_locked");
    expect(codeForStatus(429)).toBe("rate_limited");
    expect(codeForStatus(503)).toBe("service_unavailable");
    expect(codeForStatus(500)).toBe("server_error");
    expect(codeForStatus(400)).toBe("invalid_input");
  });
  it("isMissingRoute and toApiError", () => {
    expect(isMissingRoute(new ApiError({ code: "not_found", status: 404, data: { error: "not_found" } }))).toBe(true);
    expect(isMissingRoute(new ApiError({ code: "already_watching", status: 409 }))).toBe(false);
    expect(toApiError(new Error("boom"))).toMatchObject({ code: "server_error" });
  });
});
