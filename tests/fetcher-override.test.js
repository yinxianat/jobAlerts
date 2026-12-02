// Orchestrator integration (2026-11-29): the e2e-only vendor-host override must never apply in production
// or to a non-loopback / non-allow-listed base (Brief v1 changes 16 and 22 extended).
import { afterEach, describe, expect, it } from "vitest";
import { apiOverrideUrl } from "#lib/sources/fetcher.js";

const ENV = ["SOURCE_API_BASE_OVERRIDE", "SOURCE_FETCH_ALLOWLIST", "NODE_ENV", "RAILWAY_ENVIRONMENT"];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of ENV) (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]));
});

const gh = new URL("https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true");

describe("apiOverrideUrl", () => {
  it("rewrites a vendor API host to the loopback mock outside production", () => {
    process.env.NODE_ENV = "test";
    process.env.SOURCE_FETCH_ALLOWLIST = "127.0.0.1:4555";
    process.env.SOURCE_API_BASE_OVERRIDE = "http://127.0.0.1:4555";
    expect(apiOverrideUrl(gh)).toBe("http://127.0.0.1:4555/boards-api.greenhouse.io/v1/boards/acme/jobs?content=true");
  });
  it("never applies in production (NODE_ENV or RAILWAY_ENVIRONMENT)", () => {
    process.env.SOURCE_FETCH_ALLOWLIST = "127.0.0.1:4555";
    process.env.SOURCE_API_BASE_OVERRIDE = "http://127.0.0.1:4555";
    process.env.NODE_ENV = "production";
    expect(apiOverrideUrl(gh)).toBeNull();
    process.env.NODE_ENV = "test";
    process.env.RAILWAY_ENVIRONMENT = "production";
    expect(apiOverrideUrl(gh)).toBeNull();
  });
  it("requires a loopback base that is also allow-listed", () => {
    process.env.NODE_ENV = "test";
    process.env.SOURCE_API_BASE_OVERRIDE = "http://127.0.0.1:4555";
    process.env.SOURCE_FETCH_ALLOWLIST = "";
    expect(apiOverrideUrl(gh)).toBeNull();
    process.env.SOURCE_FETCH_ALLOWLIST = "127.0.0.1:4555";
    process.env.SOURCE_API_BASE_OVERRIDE = "http://169.254.169.254";
    expect(apiOverrideUrl(gh)).toBeNull();
  });
  it("leaves non-vendor hosts alone", () => {
    process.env.NODE_ENV = "test";
    process.env.SOURCE_FETCH_ALLOWLIST = "127.0.0.1:4555";
    process.env.SOURCE_API_BASE_OVERRIDE = "http://127.0.0.1:4555";
    expect(apiOverrideUrl(new URL("https://careers.acme.com/jobs"))).toBeNull();
  });
});
