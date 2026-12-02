// The client error catalogue (Brief decision 14, plan §22): every code the
// contract, the source catalogue (plan §10.4) and the UX copy name has copy
// and a recovery, and every code the server registry declares has copy.
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeError, hasCopy, KNOWN_CODES, RECOVERY_LABELS, sourceErrorMessage, GENERIC_ERROR, formatWait } from "../src/lib/client/errors.js";

// Codes named in TEAM-BRIEF (API contract + v1 changes), plan §10.4, §25 and UX §5.
const CONTRACT_CODES = [
  "invalid_input", "unauthenticated", "forbidden", "not_found", "rate_limited", "server_error",
  "registration_closed", "link_expired", "link_used", "link_invalid", "code_invalid", "code_locked",
  "username_taken", "already_set_up", "invalid_credentials", "account_locked", "account_disabled", "last_admin",
  "already_watching", "url_blocked", "not_found_or_empty",
  "ai_budget_reached",
  // plan §10.4 source catalogue
  "redirected_away", "platform_changed", "blocked", "needs_browser", "timeout", "network", "suspicious_drop", "parse_error",
  // client-side codes
  "offline", "aborted",
];

const ALLOWED_TONES = ["info", "warning", "danger", "neutral"];

describe("client error catalogue", () => {
  it.each(CONTRACT_CODES)("%s has copy and a recovery", (code) => {
    expect(hasCopy(code)).toBe(true);
    const v = describeError({ code, status: 400 });
    expect(v.message).toBeTruthy();
    if (code !== "server_error") expect(v.message).not.toBe(GENERIC_ERROR);
    expect(ALLOWED_TONES).toContain(v.tone);
    expect(Object.keys(RECOVERY_LABELS)).toContain(v.recovery);
  });

  it("every entry renders without throwing, in every context", () => {
    for (const code of KNOWN_CODES) {
      for (const ctx of ["load", "save", "login", "register", "code", "setup", "probe", "check_now", "source_retry", "settings", "admin"]) {
        const v = describeError({ code, status: 400, data: {} }, ctx);
        expect(typeof v.message).toBe("string");
        expect(v.message.length).toBeGreaterThan(0);
      }
    }
  });

  it("uses the verbatim UX copy", () => {
    expect(describeError({ code: "registration_closed" }).message).toBe("Registration is closed right now. If you were invited, use the link in your invite email.");
    expect(describeError({ code: "link_expired" }).message).toBe("This link has expired.");
    expect(describeError({ code: "link_expired" }).actionLabel).toBe("Send a new one");
    expect(describeError({ code: "link_used" }).actionLabel).toBe("Sign in");
    expect(describeError({ code: "code_invalid", data: { attemptsLeft: 3 } }).message).toBe("That code isn't right. 3 attempts left.");
    expect(describeError({ code: "code_invalid", data: { attemptsLeft: 1 } }).message).toBe("That code isn't right. 1 attempt left.");
    expect(describeError({ code: "code_locked" }).message).toBe("Too many attempts.");
    expect(describeError({ code: "code_invalid", data: { attemptsLeft: 0 } })).toMatchObject({ message: "Too many attempts.", actionLabel: "Send a new code" });
    expect(describeError({ code: "code_locked" }).actionLabel).toBe("Send a new code");
    expect(describeError({ code: "username_taken", data: { suggestions: ["yinxia.t", "yinxia_dev"] } }).message).toBe("That username is taken. Try yinxia.t or yinxia_dev.");
    expect(describeError({ code: "invalid_credentials" }).message).toBe("That username and password don't match. Try again or reset your password.");
    expect(describeError({ code: "account_locked", retryAfter: 600 }).message).toBe("Too many attempts. Try again in 10 minutes, or reset your password.");
    expect(describeError({ code: "unauthenticated" }).message).toBe("Your session ended.");
    expect(describeError({ code: "unauthenticated" }).actionLabel).toBe("Sign in again");
    expect(describeError({ code: "unauthenticated" }, "setup").message).toBe("This setup link timed out.");
    expect(describeError({ code: "unauthenticated" }, "setup").actionLabel).toBe("Verify again");
    expect(describeError({ code: "url_blocked" }).message).toBe("That address can't be checked. Use a public https:// link.");
    expect(describeError({ code: "not_a_job_board" }).message).toBe("We couldn't find job listings on that page. Try the page that lists open roles (often /careers or /jobs).");
    expect(describeError({ code: "offline" }, "save").message).toBe("You're offline. Changes won't save until you reconnect.");
    expect(describeError({ code: "ai_budget_reached" }).message).toBe("You've used today's AI allowance. It resets at midnight Pacific.");
    expect(describeError({ code: "already_watching", data: { company: "Acme Corp" } }).message).toBe("You're already watching Acme Corp.");
    expect(describeError({ code: "already_watching" }).actionLabel).toBe("Open");
  });

  it("SmartRecruiters empty probe offers Add anyway and keeps the server's {id} copy", () => {
    const v = describeError({ code: "not_found_or_empty", message: 'We found no open roles for "acme". Check the company name in the link.' }, "probe");
    expect(v.message).toBe('We found no open roles for "acme". Check the company name in the link.');
    expect(v.actionLabel).toBe("Add anyway");
  });

  it("rate limits carry a countdown", () => {
    const v = describeError({ code: "rate_limited", retryAfter: 120 }, "check_now");
    expect(v.message).toContain("{countdown}");
    expect(v.retryAfter).toBe(120);
    expect(v.recovery).toBe("retry");
  });

  it("an unknown 4xx shows the server's message with Try again; an unknown 5xx is generic", () => {
    expect(describeError({ code: "brand_new_code", status: 400, message: "Pick a shorter name." })).toMatchObject({ message: "Pick a shorter name.", recovery: "retry" });
    expect(describeError({ code: "brand_new_code", status: 500, message: "stack trace here" })).toMatchObject({ message: GENERIC_ERROR, recovery: "retry" });
  });

  it("never shows red without a recovery kind", () => {
    for (const code of KNOWN_CODES) {
      const v = describeError({ code });
      if (v.tone === "danger") expect(v.recovery, code).toBeTruthy();
    }
  });

  it("source flag copy follows plan §10.4", () => {
    expect(sourceErrorMessage("not_found")).toBe("Link broken: this hiring page no longer exists.");
    expect(sourceErrorMessage("redirected_away", { host: "acme.com" })).toBe("This page now redirects to acme.com.");
    expect(sourceErrorMessage("platform_changed", { company: "Acme", from: "Greenhouse", to: "Workday" })).toBe("Acme moved from Greenhouse to Workday.");
    expect(sourceErrorMessage("blocked")).toBe("The site blocked our check.");
    expect(sourceErrorMessage("needs_browser")).toBe("This page needs a browser to read. We can't check it yet.");
    expect(sourceErrorMessage("timeout")).toBe("Couldn't check today; will retry.");
    expect(sourceErrorMessage("suspicious_drop", { company: "Acme", from: 40, to: 0 })).toBe("Acme went from 40 roles to 0 overnight. That's unusual, so we didn't mark anything closed.");
    expect(sourceErrorMessage("parse_error")).toBe("We couldn't read this page's format.");
    expect(sourceErrorMessage("something_new")).toBe("We couldn't check this hiring page.");
  });

  it("formatWait", () => {
    expect(formatWait(45)).toBe("45s");
    expect(formatWait(61)).toBe("2 min");
    expect(formatWait(3600)).toBe("1 h");
    expect(formatWait(3900)).toBe("1 h 5 min");
  });

  // Brief v1 change 44: the client-copy test iterates src/lib/errors/codes.js (Backend-Platform).
  const registry = path.resolve(import.meta.dirname, "../src/lib/errors/codes.js");
  it.skipIf(!existsSync(registry))("every code in the server registry has client copy", async () => {
    const mod = await import(registry);
    const codes = new Set();
    if (typeof mod.loadErrorCodes === "function") {
      const { codes: table, missingSources } = await mod.loadErrorCodes();
      if (missingSources?.length) console.warn(`client-copy test: registry parts missing: ${missingSources.join(", ")}`);
      Object.keys(table).forEach((k) => codes.add(k));
    } else {
      for (const [name, value] of Object.entries(mod)) {
        if (value && typeof value === "object" && /codes?$|errors?$/i.test(name)) Object.keys(value).forEach((k) => codes.add(k));
      }
    }
    expect(codes.size).toBeGreaterThan(0);
    const missing = [...codes].filter((c) => /^[a-z][a-z0-9_]*$/.test(c) && !hasCopy(c));
    expect(missing, `codes without client copy: ${missing.join(", ")}`).toEqual([]);
  });
});
