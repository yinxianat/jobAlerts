// Production gating (Brief v1 change 16, SEC-6, AHA rule 21).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { isProduction, secretProblem, unsafeConfigProblems, assertSafeConfig, devEmailLinksEnabled, getAdminEmails, positiveNumberFromEnv } from "#lib/env.js";
import { mockEnabled } from "#lib/ai/mock.js";
import { snapshotEnv } from "./platform-helpers.js";

let restore;
beforeEach(() => {
  restore = snapshotEnv();
  for (const k of ["AI_MOCK", "SOURCE_FETCH_ALLOWLIST", "DEV_EMAIL_LINKS", "RAILWAY_ENVIRONMENT"]) delete process.env[k];
  process.env.SESSION_SECRET = "a".repeat(64);
  process.env.EMAIL_TOKEN_SECRET = "b".repeat(64);
  process.env.BASE_URL = "https://careerplans.example.com";
});
afterEach(() => restore());

describe("isProduction", () => {
  it("is true for NODE_ENV=production or any RAILWAY_ENVIRONMENT", () => {
    process.env.NODE_ENV = "test";
    expect(isProduction()).toBe(false);
    process.env.RAILWAY_ENVIRONMENT = "production";
    expect(isProduction()).toBe(true);
    delete process.env.RAILWAY_ENVIRONMENT;
    process.env.NODE_ENV = "production";
    expect(isProduction()).toBe(true);
  });
});

describe("assertSafeConfig", () => {
  it("passes a clean production config", () => {
    process.env.NODE_ENV = "production";
    let code = null;
    expect(assertSafeConfig({ exit: (c) => (code = c) })).toEqual([]);
    expect(code).toBeNull();
  });

  it.each([
    ["AI_MOCK", "1", "ai_mock_set_in_production"],
    ["SOURCE_FETCH_ALLOWLIST", "127.0.0.1:4555", "source_fetch_allowlist_set_in_production"],
    ["DEV_EMAIL_LINKS", "1", "dev_email_links_set_in_production"],
    ["SESSION_SECRET", "short", "session_secret_weak"],
    ["EMAIL_TOKEN_SECRET", "replace-with-a-different-hex-32", "email_token_secret_placeholder"],
    ["BASE_URL", "http://careerplans.example.com", "base_url_not_https"],
  ])("exits non-zero in production when %s=%s", (name, value, problem) => {
    process.env.NODE_ENV = "production";
    process.env[name] = value;
    let code = null;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(assertSafeConfig({ exit: (c) => (code = c) })).toContain(problem);
    expect(code).toBe(1);
  });

  it("refuses equal secrets and Railway without NODE_ENV=production", () => {
    process.env.NODE_ENV = "development";
    process.env.RAILWAY_ENVIRONMENT = "production";
    process.env.EMAIL_TOKEN_SECRET = process.env.SESSION_SECRET;
    expect(unsafeConfigProblems()).toEqual(expect.arrayContaining(["secrets_equal", "node_env_not_production_on_railway"]));
  });

  it("allows test doubles outside production with a loopback BASE_URL", () => {
    process.env.NODE_ENV = "development";
    process.env.BASE_URL = "http://localhost:3100";
    process.env.AI_MOCK = "1";
    process.env.DEV_EMAIL_LINKS = "1";
    expect(unsafeConfigProblems()).toEqual([]);
    expect(mockEnabled()).toBe(true);
    expect(devEmailLinksEnabled()).toBe(true);
  });

  it("the AI mock and devLink can never run in production, even if the guard was bypassed", () => {
    process.env.NODE_ENV = "development";
    process.env.RAILWAY_ENVIRONMENT = "production";
    process.env.AI_MOCK = "1";
    process.env.DEV_EMAIL_LINKS = "1";
    expect(mockEnabled()).toBe(false);
    expect(devEmailLinksEnabled()).toBe(false);
  });
});

describe("helpers", () => {
  it("secretProblem names the problem", () => {
    delete process.env.SESSION_SECRET;
    expect(secretProblem("SESSION_SECRET")).toBe("missing");
    process.env.SESSION_SECRET = "replace-with-openssl-rand-hex-32";
    expect(secretProblem("SESSION_SECRET")).toBe("placeholder");
  });

  it("ADMIN_EMAILS is split, trimmed and lowercased; empty means nobody", () => {
    process.env.ADMIN_EMAILS = " A@Example.com,, b@example.com ,not-an-email";
    expect(getAdminEmails()).toEqual(["a@example.com", "b@example.com"]);
    process.env.ADMIN_EMAILS = "";
    expect(getAdminEmails()).toEqual([]);
  });

  it("budget numbers must be finite and positive (Brief v1 change 35)", () => {
    for (const bad of ["0", "-5", "abc", "Infinity"]) {
      process.env.AI_DAILY_BUDGET_CENTS = bad;
      expect(positiveNumberFromEnv("AI_DAILY_BUDGET_CENTS", 200)).toEqual({ value: 200, valid: false });
    }
    process.env.AI_DAILY_BUDGET_CENTS = "350";
    expect(positiveNumberFromEnv("AI_DAILY_BUDGET_CENTS", 200)).toEqual({ value: 350, valid: true });
  });
});
