// SEC-P2-19 / V1-13: in production, or with a non-loopback BASE_URL, no research fixture is read and
// every new e2e override host is null. fs is spied on so a read anywhere in the mock would show up.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const readFile = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal();
  readFile.mockImplementation(actual.readFile);
  return { ...actual, readFile, default: { ...actual, readFile } };
});
vi.mock("#lib/alerts.js", () => ({ alertError: vi.fn(async () => ({})), alertEvent: vi.fn(async () => ({})) }));

const mock = await import("#lib/ai/mock.js");
const { apiOverrideUrl, OVERRIDE_HOST_PATTERNS } = await import("#lib/sources/fetcher.js");

const ENV = ["AI_MOCK", "BASE_URL", "NODE_ENV", "RAILWAY_ENVIRONMENT", "SOURCE_API_BASE_OVERRIDE", "SOURCE_FETCH_ALLOWLIST"];
let saved;
beforeEach(() => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  process.env.AI_MOCK = "1";
  process.env.BASE_URL = "http://localhost:3000";
  process.env.NODE_ENV = "test";
  delete process.env.RAILWAY_ENVIRONMENT;
  process.env.SOURCE_FETCH_ALLOWLIST = "127.0.0.1:4555";
  process.env.SOURCE_API_BASE_OVERRIDE = "http://127.0.0.1:4555";
  readFile.mockClear();
});
afterEach(() => {
  for (const k of ENV) (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]));
});

const NEW_HOSTS = ["https://apply.workable.com/api/v1/widget/accounts/acme", "https://www.governmentjobs.com/careers/acme", "https://projects.propublica.org/nonprofits/api/v2/search.json?q=x", "https://mock-careers.test/acme/about"];

describe("mock fixture gate", () => {
  it("reads a fixture locally (control)", async () => {
    expect(await mock.loadResearchFixture("MockAcme")).toMatchObject({ stopReasons: ["end_turn"] });
    expect(readFile).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["NODE_ENV=production", () => { process.env.NODE_ENV = "production"; }],
    ["RAILWAY_ENVIRONMENT set", () => { process.env.RAILWAY_ENVIRONMENT = "production"; }],
    ["non-loopback BASE_URL", () => { process.env.BASE_URL = "https://careerplans.example.com"; }],
  ])("%s: no fixture is read, the mock is off and every new override is null", async (_name, apply) => {
    apply();
    expect(mock.mockEnabled()).toBe(false);
    expect(await mock.loadResearchFixture("MockAcme")).toBeNull();
    await expect(mock.mockResearchMessage({ messages: [{ role: "user", content: "MockAcme" }], turn: 0 })).rejects.toMatchObject({ kind: "INFRASTRUCTURE" });
    await expect(mock.mockMessage({ messages: [{ role: "user", content: "MockAcme" }], outputSchema: { type: "object" } })).rejects.toMatchObject({ kind: "INFRASTRUCTURE" });
    expect(readFile).not.toHaveBeenCalled();
    for (const u of NEW_HOSTS) expect(apiOverrideUrl(new URL(u))).toBeNull();
  });

  it("only exact case words reach the file system", async () => {
    for (const w of ["../MockAcme", "MockAcme/../../x", "mockacme", "MockACME", "Mock", "MockAcme1", "Mock-Acme"]) expect(await mock.loadResearchFixture(w)).toBeNull();
    expect(readFile).not.toHaveBeenCalled();
    expect(mock.mockCaseIn('{"typedName": "MockAcme Inc"}')).toBe("MockAcme");
    expect(mock.mockCaseIn("MockCalPERS")).toBeNull();
  });

  it("the override covers exactly the listed hosts, locally", () => {
    expect(OVERRIDE_HOST_PATTERNS).toHaveLength(4);
    for (const u of NEW_HOSTS) expect(apiOverrideUrl(new URL(u))).toMatch(/^http:\/\/127\.0\.0\.1:4555\//);
    for (const u of ["https://evil.workable.com/x", "https://apply.workable.com.evil.net/x", "https://mock-careers.test.evil.net/", "https://governmentjobs.com/careers/x", "https://careers.acme.com/jobs"]) {
      expect(apiOverrideUrl(new URL(u))).toBeNull();
    }
  });
});
