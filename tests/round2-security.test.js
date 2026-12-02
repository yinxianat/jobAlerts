// Round-2 security fixes (R2-17..R2-22; SEC-R1-1, -2, -3, -5, -6, -7). Each test reproduces the
// reviewed attack against the real route or module and the real test database.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("#lib/mailer.js", async (importOriginal) => ({ ...(await importOriginal()), sendMail: vi.fn(async () => ({ delivered: true })) }));
vi.mock("#lib/alerts.js", () => ({ alertError: vi.fn(async () => ({})), alertEvent: vi.fn(async () => ({})) }));

const prisma = (await import("#lib/db.js")).default;
const { _resetRateLimits } = await import("#lib/rate-limit.js");
const { _resetDecoys } = await import("#lib/auth/tokens.js");
const { canonicalEmail } = await import("#lib/email-check.js");
const { localSwitchesAllowed, devEmailLinksEnabled, ignoredLocalSwitches, assertSafeConfig } = await import("#lib/env.js");
const { mockEnabled } = await import("#lib/ai/mock.js");
const { apiOverrideUrl } = await import("#lib/sources/fetcher.js");
const { guardedRequest, JSON_TYPES } = await import("#lib/url-guard.js");
const { redact } = await import("#lib/redact.js");
const { jsonRequest, cookieFrom, snapshotEnv, authEnv, resetDatabase } = await import("./platform-helpers.js");
const register = await import("../src/app/api/auth/register/route.js");
const verify = await import("../src/app/api/auth/verify/route.js");
const setup = await import("../src/app/api/auth/setup-account/route.js");
const login = await import("../src/app/api/auth/login/route.js");
const forgot = await import("../src/app/api/auth/forgot/route.js");
const reset = await import("../src/app/api/auth/reset/route.js");
const probeRoute = await import("../src/app/api/sources/probe/route.js");

const PASSWORD = "correct horse battery";
let restore;
beforeEach(async () => {
  restore = snapshotEnv();
  authEnv();
  _resetRateLimits();
  _resetDecoys();
  await resetDatabase();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  restore();
  vi.restoreAllMocks();
});

const post = (route, url, body, { cookie, ip } = {}) => route.POST(jsonRequest(url, { body, cookie, headers: ip ? { "x-real-ip": ip } : {} }));

async function account(username, email) {
  const reg = await (await post(register, "/api/auth/register", { email })).json();
  const token = new URL(reg.devLink).searchParams.get("token");
  const grant = cookieFrom(await post(verify, "/api/auth/verify", { purpose: "VERIFY_EMAIL", token }));
  const res = await post(setup, "/api/auth/setup-account", { username, password: PASSWORD }, { cookie: grant });
  expect(res.status).toBe(200);
  return { cookie: cookieFrom(res), user: (await res.json()).user };
}

describe("R2-17 login limiter counts failures only and never blocks a known network", () => {
  it("20 failures from rotating IPs don't stop the owner's correct password from a known network", async () => {
    await account("ownerjane", "owner@example.com");
    expect((await post(login, "/api/auth/login", { identifier: "ownerjane", password: PASSWORD })).status).toBe(200); // known network 203.0.113.x
    for (let i = 0; i < 22; i += 1) await post(login, "/api/auth/login", { identifier: "ownerjane", password: "wrong wrong wrong" }, { ip: `198.51.${100 + Math.floor(i / 5)}.${i}` });
    const stranger = await post(login, "/api/auth/login", { identifier: "ownerjane", password: "wrong wrong wrong" }, { ip: "192.0.2.50" });
    expect([423, 429]).toContain(stranger.status); // the lockout or the bucket stops the stranger
    const owner = await post(login, "/api/auth/login", { identifier: "ownerjane", password: PASSWORD });
    expect(owner.status).toBe(200);
  });

  it("successful sign-ins never fill the bucket", async () => {
    await account("busy", "busy@example.com");
    for (let i = 0; i < 25; i += 1) {
      const res = await post(login, "/api/auth/login", { identifier: "busy", password: PASSWORD }, { ip: `198.51.${100 + Math.floor(i / 9)}.${i}` });
      expect(res.status).toBe(200);
    }
  });
});

describe("R2-18 no enumeration through codes", () => {
  it("a wrong reset code reads the same for a real account and an unknown address, counting down from 5", async () => {
    await account("real", "real@example.com");
    await post(forgot, "/api/auth/forgot", { email: "real@example.com" });
    await post(forgot, "/api/auth/forgot", { email: "ghost@example.com" });
    const tokenCode = "000000";
    const attempt = (email) => post(reset, "/api/auth/reset", { email, code: tokenCode, password: "another good passphrase" });
    for (let left = 4; left >= 0; left -= 1) {
      const [a, b] = [await attempt("real@example.com"), await attempt("ghost@example.com")];
      const [ja, jb] = [await a.json(), await b.json()];
      // A real code could be 000000 by chance; skip the comparison in that 1-in-a-million case.
      if (ja.error === undefined) return;
      expect(a.status).toBe(b.status);
      expect(jb).toEqual(ja);
      if (left > 0) expect(ja).toMatchObject({ error: "code_invalid", attemptsLeft: left });
      else expect(ja.error).toBe("code_invalid");
    }
    const [a, b] = [await (await attempt("real@example.com")).json(), await (await attempt("ghost@example.com")).json()];
    expect(a.error).toBe("code_locked");
    expect(b).toEqual(a);
  });

  it("an expired code answers like a wrong code, not 'expired'", async () => {
    await post(register, "/api/auth/register", { email: "late@example.com" });
    await prisma.emailToken.updateMany({ where: { email: "late@example.com" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await post(verify, "/api/auth/verify", { purpose: "VERIFY_EMAIL", email: "late@example.com", code: "123456" });
    expect(await res.json()).toMatchObject({ error: "code_invalid", attemptsLeft: 4 });
  });
});

describe("R2-19 canonical email and ADMIN_EMAILS", () => {
  it("strips +tag and dots for Gmail only", () => {
    expect(canonicalEmail("A.B+x@GMail.com")).toBe("ab@gmail.com");
    expect(canonicalEmail("a.b+x@googlemail.com")).toBe("ab@gmail.com");
    expect(canonicalEmail("Owner+x@Corp.com")).toBe("owner+x@corp.com");
    expect(canonicalEmail("first.last@corp.com")).toBe("first.last@corp.com");
  });

  it("owner+x@corp.com is a separate account and is never promoted by ADMIN_EMAILS=owner@corp.com", async () => {
    process.env.ADMIN_EMAILS = "owner@corp.com";
    const { user: squatter } = await account("squat", "owner+x@corp.com");
    expect(squatter.isAdmin).toBe(false);
    const { user: owner } = await account("theowner", "owner@corp.com");
    expect(owner.isAdmin).toBe(true);
    expect(owner.id).not.toBe(squatter.id);
  });

  it("a Gmail variant registers the same account, and the token goes to the address typed", async () => {
    await post(register, "/api/auth/register", { email: "jo.doe@gmail.com" });
    await post(register, "/api/auth/register", { email: "jodoe+cp@gmail.com" });
    expect(await prisma.user.count()).toBe(1);
    const live = await prisma.emailToken.findMany({ where: { consumedAt: null } });
    expect(live.map((t) => t.email)).toEqual(["jodoe+cp@gmail.com"]);
  });
});

describe("R2-20 local-only switches need a loopback BASE_URL", () => {
  it("are inert with a non-loopback BASE_URL outside production, and assertSafeConfig says so", () => {
    process.env.NODE_ENV = "development";
    process.env.BASE_URL = "https://staging.example.com";
    process.env.DEV_EMAIL_LINKS = "1";
    process.env.AI_MOCK = "1";
    process.env.SOURCE_FETCH_ALLOWLIST = "127.0.0.1:4555";
    process.env.SOURCE_API_BASE_OVERRIDE = "http://127.0.0.1:4555";
    expect(localSwitchesAllowed()).toBe(false);
    expect(devEmailLinksEnabled()).toBe(false);
    expect(mockEnabled()).toBe(false);
    expect(apiOverrideUrl(new URL("https://boards-api.greenhouse.io/v1/boards/acme/jobs"))).toBeNull();
    expect(ignoredLocalSwitches()).toEqual(expect.arrayContaining(["DEV_EMAIL_LINKS", "AI_MOCK"]));
    let exited = null;
    assertSafeConfig({ exit: (c) => (exited = c) });
    expect(exited).toBeNull();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("[CRITICAL]"));
  });

  it("devCode is not returned to a non-loopback deployment", async () => {
    process.env.BASE_URL = "https://staging.example.com";
    const body = await (await post(forgot, "/api/auth/forgot", { email: "x@example.com" })).json();
    expect(body.devCode).toBeUndefined();
  });
});

describe("R2-21 USAJOBS secrets", () => {
  const lookup = vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
  const json = () => ({ status: 200, headers: { "content-type": "application/json" }, body: Buffer.from("{}") });

  it("never follows https→http on the same host with a key header", async () => {
    const transport = vi.fn(async (url) => (url.protocol === "https:" ? { status: 302, headers: { location: "http://data.usajobs.gov/api/search" } } : json()));
    await expect(guardedRequest("https://data.usajobs.gov/api/search", { lookup, transport, allowedTypes: JSON_TYPES, headers: { "Authorization-Key": "k".repeat(20) } }))
      .rejects.toMatchObject({ code: "url_blocked" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("sameHostRedirectsOnly also refuses a scheme change", async () => {
    const transport = vi.fn(async (url) => (url.protocol === "https:" ? { status: 302, headers: { location: "http://data.usajobs.gov/x" } } : json()));
    await expect(guardedRequest("https://data.usajobs.gov/x", { lookup, transport, allowedTypes: JSON_TYPES, sameHostRedirectsOnly: true }))
      .rejects.toMatchObject({ code: "url_blocked", detail: "redirect_off_host" });
  });

  it("redact() removes the USAJOBS key and contact address literally", () => {
    process.env.USAJOBS_API_KEY = "Zx9Qw8Er7Ty6Ui5Op4";
    process.env.USAJOBS_USER_AGENT_EMAIL = "contact@agency.example";
    const out = redact("key=Zx9Qw8Er7Ty6Ui5Op4 from contact@agency.example");
    expect(out).not.toContain("Zx9Qw8Er7Ty6Ui5Op4");
    expect(out).not.toContain("contact@agency.example");
  });
});

describe("R2-22 probe caps are counted inside the enqueue lock", () => {
  it("50 parallel probes never exceed 20 per hour", async () => {
    const { cookie } = await account("prober", "prober@example.com");
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => probeRoute.POST(jsonRequest("/api/sources/probe", { body: { url: `https://boards.greenhouse.io/c${i}` }, cookie }))));
    const accepted = results.filter((r) => r.status === 202).length;
    expect(accepted).toBeLessThanOrEqual(10); // the 10-active-items cap bites first
    expect(await prisma.workItem.count({ where: { type: "source.probe" } })).toBe(accepted);
  });
});
