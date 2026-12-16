// Unit tests for src/lib/client/next-path.js.
import { describe, expect, it } from "vitest";
import { safeNextPath, sanitizeNext, loginUrl, isAuthPath, DEFAULT_NEXT } from "../src/lib/client/next-path.js";

describe("next-path", () => {
  it("accepts same-origin app paths", () => {
    expect(safeNextPath("/jobs?tab=saved")).toBe("/jobs?tab=saved");
    expect(safeNextPath("/companies/abc")).toBe("/companies/abc");
  });
  it("rejects off-site, protocol-relative, backslash, control chars and auth pages", () => {
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "/jobs\\x", "/a\nb", "/", "/login", "/login?next=/x", "/register", "/verify?token=x", "/setup-account", "/forgot", "/reset", "/api/auth/me", "", null, 42, "x".repeat(600)]) {
      expect(safeNextPath(bad), String(bad).slice(0, 40)).toBeNull();
    }
  });
  it("sanitizeNext falls back to the home (Skill Mall)", () => {
    expect(DEFAULT_NEXT).toBe("/mall");
    expect(sanitizeNext("//evil")).toBe("/mall");
    expect(sanitizeNext("/jobs")).toBe("/jobs");
  });
  it("loginUrl carries a safe next and the reason", () => {
    expect(loginUrl("/jobs?tab=saved", { reason: "expired" })).toBe("/login?next=%2Fjobs%3Ftab%3Dsaved&reason=expired");
    expect(loginUrl("https://evil.example")).toBe("/login");
    expect(loginUrl("/login")).toBe("/login");
  });
  it("isAuthPath", () => {
    expect(isAuthPath("/verify")).toBe(true);
    expect(isAuthPath("/reset/x")).toBe(true);
    expect(isAuthPath("/today")).toBe(false);
    expect(isAuthPath("/loginx")).toBe(false);
  });
});
