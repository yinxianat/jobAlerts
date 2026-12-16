// The exact bodies the auth pages post (Brief v1 change 8, AHA rule 14).
import { describe, expect, it } from "vitest";
import { purposeFromUrl, verifyRequestBody, resetRequestBody, resendRequestBody, afterSetupPath } from "../src/lib/client/auth.js";

describe("auth request bodies", () => {
  it("verify with a token sends {purpose, token} and nothing else", () => {
    expect(verifyRequestBody({ purpose: "VERIFY_EMAIL", token: "tok123" })).toStrictEqual({ purpose: "VERIFY_EMAIL", token: "tok123" });
    expect(verifyRequestBody({ purpose: "INVITE", token: "t" })).toStrictEqual({ purpose: "INVITE", token: "t" });
  });
  it("verify with a code sends {purpose, email, code} with digits only", () => {
    expect(verifyRequestBody({ purpose: "VERIFY_EMAIL", email: " a@b.co ", code: "12 34-56" })).toStrictEqual({ purpose: "VERIFY_EMAIL", email: "a@b.co", code: "123456" });
  });
  it("verify never sends a purpose outside VERIFY_EMAIL/INVITE", () => {
    expect(verifyRequestBody({ purpose: "RESET_PASSWORD", token: "t" }).purpose).toBe("VERIFY_EMAIL");
    expect(verifyRequestBody({ purpose: undefined, token: "t" }).purpose).toBe("VERIFY_EMAIL");
  });
  it("purposeFromUrl", () => {
    expect(purposeFromUrl("INVITE")).toBe("INVITE");
    expect(purposeFromUrl("invite")).toBe("INVITE");
    expect(purposeFromUrl("RESET_PASSWORD")).toBe("RESET_PASSWORD");
    expect(purposeFromUrl("")).toBe("VERIFY_EMAIL");
    expect(purposeFromUrl("ADMIN")).toBe("VERIFY_EMAIL");
    expect(purposeFromUrl(["INVITE"])).toBe("VERIFY_EMAIL");
  });
  it("reset always sends purpose RESET_PASSWORD", () => {
    expect(resetRequestBody({ token: "t", password: "p".repeat(12) })).toStrictEqual({ purpose: "RESET_PASSWORD", token: "t", password: "p".repeat(12) });
    expect(resetRequestBody({ email: "a@b.co", code: "123456", password: "x" })).toStrictEqual({ purpose: "RESET_PASSWORD", email: "a@b.co", code: "123456", password: "x" });
  });
  it("resend keeps the purpose (INVITE accepted, FE-6), defaulting to VERIFY_EMAIL", () => {
    expect(resendRequestBody({ email: "a@b.co", purpose: "INVITE" })).toStrictEqual({ email: "a@b.co", purpose: "INVITE" });
    expect(resendRequestBody({ email: "a@b.co", purpose: "ADMIN" })).toStrictEqual({ email: "a@b.co", purpose: "VERIFY_EMAIL" });
    expect(resendRequestBody({ email: "a@b.co", purpose: "RESET_PASSWORD" })).toStrictEqual({ email: "a@b.co", purpose: "RESET_PASSWORD" });
  });
  it("after setup: always the Skill Mall; job setup is optional (owner decision 2026-12-16)", () => {
    expect(afterSetupPath({ onboardedAt: null })).toBe("/mall");
    expect(afterSetupPath(undefined)).toBe("/mall");
    expect(afterSetupPath({ onboardedAt: "2026-11-28T10:00:00Z" })).toBe("/mall");
  });
});
