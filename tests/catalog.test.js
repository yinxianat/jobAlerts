// Catalogues enforced by tests (Leeway rule 12, Brief v1 change 43).
import { describe, expect, it } from "vitest";
import * as PrismaEnums from "../src/generated/prisma/enums.ts";
import { ENUMS } from "#lib/catalog/index.js";
import { FEATURE_CODES } from "#lib/catalog/error-codes.js";
import { SOURCE_ACTIONS, SOURCE_ERRORS, sourceErrorMessage } from "#lib/sources/errors.js";

describe("catalog enums mirror Prisma", () => {
  it("every Prisma enum is mirrored exactly, in order", () => {
    const prismaNames = Object.keys(PrismaEnums).filter((k) => typeof PrismaEnums[k] === "object");
    expect(Object.keys(ENUMS).sort()).toEqual(prismaNames.sort());
    for (const name of prismaNames) expect([...ENUMS[name]], name).toEqual(Object.values(PrismaEnums[name]));
  });
});

describe("source error catalogue (plan §10.4)", () => {
  it("every entry is complete and its status is a SourceStatus", () => {
    for (const [code, e] of Object.entries(SOURCE_ERRORS)) {
      expect(e.userMessage, code).toBeTruthy();
      expect(e.adminHint, code).toBeTruthy();
      expect(typeof e.retryable, code).toBe("boolean");
      expect(e.status === null || ENUMS.SourceStatus.includes(e.status), code).toBe(true);
      for (const a of e.actions) expect(SOURCE_ACTIONS, `${code}:${a}`).toContain(a);
      if (!e.probeOnly) expect(e.actions.length, `${code} has a recovery action`).toBeGreaterThan(0);
    }
  });
  it("templates never leak braces", () => {
    for (const code of Object.keys(SOURCE_ERRORS)) expect(sourceErrorMessage(code), code).not.toMatch(/[{}]/);
    expect(sourceErrorMessage("suspicious_drop", { company: "Acme", from: 40, to: 0 })).toBe("Acme went from 40 roles to 0 overnight. That's unusual, so we didn't mark anything closed.");
  });
  it("feature codes have a status and a message", () => {
    for (const [code, e] of Object.entries(FEATURE_CODES)) {
      expect(Number.isInteger(e.status), code).toBe(true);
      expect(e.message, code).toBeTruthy();
    }
  });
});
