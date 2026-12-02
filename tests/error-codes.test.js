// One registry of server error codes (decision 14, Brief v1 change 44); every code has client copy.
import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { loadErrorCodes } from "#lib/errors/codes.js";
import { PLATFORM_CODES } from "#lib/errors/platform-codes.js";

const { codes, sourceCodes, conflicts } = await loadErrorCodes();
const clientPath = new URL("../src/lib/client/errors.js", import.meta.url);
const client = existsSync(clientPath) ? await import("#lib/client/errors.js") : null;

describe("error code registry", () => {
  it("merges Platform, Features and source codes", () => {
    for (const code of Object.keys(PLATFORM_CODES)) expect(codes[code]).toBeDefined();
    expect(Object.keys(sourceCodes).length).toBeGreaterThan(0);
  });

  it("no two owners define the same code differently", () => {
    expect(conflicts).toEqual([]);
  });

  it("every code has an HTTP status and a message", () => {
    for (const [code, def] of Object.entries({ ...codes, ...Object.fromEntries(Object.entries(sourceCodes).map(([k, v]) => [`source:${k}`, v])) })) {
      expect(Number.isInteger(def.status), code).toBe(true);
      expect(typeof def.message === "string" && def.message.length > 0, code).toBe(true);
    }
  });

  it.skipIf(!client)("every server code has client copy (src/lib/client/errors.js)", () => {
    const missing = Object.keys(codes).filter((code) => !client.hasCopy(code));
    expect(missing).toEqual([]);
    const missingFlags = Object.keys(sourceCodes).filter((code) => !Object.hasOwn(client.SOURCE_COPY, code));
    expect(missingFlags).toEqual([]);
  });
});

describe("jsonError refuses undeclared codes outside production (R2-26)", () => {
  it("throws for an unknown code and passes a declared one", async () => {
    const { jsonError } = await import("#lib/http.js");
    expect(() => jsonError(400, "made_up_code", "x")).toThrow(/undeclared/);
    expect(jsonError(400, "invalid_input", "x").status).toBe(400);
    expect(jsonError(200, "suspicious_drop", "x").status).toBe(200);
  });
});
