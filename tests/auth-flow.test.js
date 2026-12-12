// Auth flows end to end against the real test database (decisions 5–10, Brief v1 changes 8–15).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("#lib/mailer.js", async (importOriginal) => ({ ...(await importOriginal()), sendMail: vi.fn(async () => ({ delivered: true })) }));
vi.mock("#lib/alerts.js", () => ({ alertError: vi.fn(async () => ({})), alertEvent: vi.fn(async () => ({})) }));

const prisma = (await import("#lib/db.js")).default;
const { sendMail } = await import("#lib/mailer.js");
const { _resetRateLimits } = await import("#lib/rate-limit.js");
const { jsonRequest, cookieFrom, snapshotEnv, authEnv, resetDatabase } = await import("./platform-helpers.js");
const register = await import("../src/app/api/auth/register/route.js");
const resend = await import("../src/app/api/auth/resend/route.js");
const verify = await import("../src/app/api/auth/verify/route.js");
const setup = await import("../src/app/api/auth/setup-account/route.js");
const available = await import("../src/app/api/auth/username-available/route.js");
const login = await import("../src/app/api/auth/login/route.js");
const logout = await import("../src/app/api/auth/logout/route.js");
const logoutOthers = await import("../src/app/api/auth/logout-others/route.js");
const forgot = await import("../src/app/api/auth/forgot/route.js");
const reset = await import("../src/app/api/auth/reset/route.js");
const me = await import("../src/app/api/auth/me/route.js");
const config = await import("../src/app/api/auth/config/route.js");
const sessions = await import("../src/app/api/sessions/route.js");
const sessionById = await import("../src/app/api/sessions/[id]/route.js");
const meRoute = await import("../src/app/api/me/route.js");
const password = await import("../src/app/api/me/password/route.js");

const PASSWORD = "correct horse battery";
let restore;
beforeEach(async () => {
  restore = snapshotEnv();
  authEnv();
  _resetRateLimits();
  await resetDatabase();
  vi.mocked(sendMail).mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  restore();
  vi.restoreAllMocks();
});

const post = (route, url, body, cookie) => route.POST(jsonRequest(url, { body, cookie }));
const params = (id) => ({ params: Promise.resolve({ id }) });

async function registerAndVerify(email = "Jane.Doe+jobs@Example.com") {
  const reg = await post(register, "/api/auth/register", { email });
  const body = await reg.json();
  const token = new URL(body.devLink).searchParams.get("token");
  const res = await post(verify, "/api/auth/verify", { purpose: "VERIFY_EMAIL", token });
  return { reg: body, res, grant: cookieFrom(res) };
}

async function fullAccount(username = "jane", email = "jane@example.com") {
  const { grant } = await registerAndVerify(email);
  const res = await post(setup, "/api/auth/setup-account", { username, password: PASSWORD }, grant);
  expect(res.status).toBe(200);
  return { cookie: cookieFrom(res), user: (await res.json()).user };
}

describe("register → verify → setup-account → login", () => {
  it("runs the whole flow and issues the right sessions", async () => {
    const { reg, res, grant } = await registerAndVerify();
    expect(reg).toMatchObject({ ok: true, expiresInMinutes: 30, codeLength: 6, purpose: "VERIFY_EMAIL" });
    expect(reg.devLink).toContain("purpose=VERIFY_EMAIL");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, next: "/setup-account", needsSetup: true });
    expect(grant).toMatch(/^cp_session=/);

    // A setup grant is not a session anywhere else (Brief v1 change 10).
    expect((await me.GET(jsonRequest("/api/auth/me", { method: "GET", cookie: grant }))).status).toBe(401);
    const info = await setup.GET(jsonRequest("/api/auth/setup-account", { method: "GET", cookie: grant }));
    expect(await info.json()).toMatchObject({ email: "jane.doe+jobs@example.com", suggestedUsername: "jane.doe" });
    const avail = await available.GET(jsonRequest("/api/auth/username-available?u=jane", { method: "GET", cookie: grant }));
    expect(await avail.json()).toMatchObject({ available: true });

    const done = await post(setup, "/api/auth/setup-account", { username: "Jane", password: PASSWORD }, grant);
    expect(done.status).toBe(200);
    const full = cookieFrom(done);
    expect((await done.json()).user).toMatchObject({ username: "jane", role: "USER", isAdmin: false });
    // The grant was revoked with every other session.
    expect((await setup.GET(jsonRequest("/api/auth/setup-account", { method: "GET", cookie: grant }))).status).toBe(401);
    const meRes = await me.GET(jsonRequest("/api/auth/me", { method: "GET", cookie: full }));
    expect(meRes.status).toBe(200);
    expect((await meRes.json()).aiUsage).toMatchObject({ budgetCents: 0 }); // self-registered start at $0

    const byEmail = await post(login, "/api/auth/login", { identifier: "JANEDOE+other@example.com", password: PASSWORD, next: "//evil.example" });
    expect(byEmail.status).toBe(401); // canonicalisation strips nothing outside gmail (R2-19)
    expect((await post(login, "/api/auth/login", { identifier: "Jane.Doe@example.com", password: PASSWORD })).status).toBe(401);
    const ok = await post(login, "/api/auth/login", { identifier: "Jane.Doe+Jobs@example.com", password: PASSWORD, next: "//evil.example" });
    expect(ok.status).toBe(200);
    expect((await ok.json()).next).toBe("/today");
  });

  it("the verify page body without purpose is a 400 field purpose (ENG-6)", async () => {
    const reg = await (await post(register, "/api/auth/register", { email: "a@example.com" })).json();
    const token = new URL(reg.devLink).searchParams.get("token");
    const res = await post(verify, "/api/auth/verify", { token });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_input", field: "purpose" });
  });

  it("verifies by code, and setup-account twice is already_set_up", async () => {
    const reg = await (await post(register, "/api/auth/register", { email: "code@example.com" })).json();
    const res = await post(verify, "/api/auth/verify", { purpose: "VERIFY_EMAIL", email: "code@example.com", code: `${reg.devCode.slice(0, 3)} ${reg.devCode.slice(3)}` });
    expect(res.status).toBe(200);
    const grant = cookieFrom(res);
    const [a, b] = await Promise.all([
      post(setup, "/api/auth/setup-account", { username: "first", password: PASSWORD }, grant),
      post(setup, "/api/auth/setup-account", { username: "second", password: PASSWORD }, grant),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });

  it("rejects weak passwords and taken usernames with a field", async () => {
    await fullAccount("taken", "one@example.com");
    const { grant } = await registerAndVerify("two@example.com");
    const weak = await post(setup, "/api/auth/setup-account", { username: "newname", password: "1234567890" }, grant);
    expect(await weak.json()).toMatchObject({ error: "invalid_input", field: "password" });
    const same = await post(setup, "/api/auth/setup-account", { username: "longusername", password: "longusername" }, grant);
    expect((await same.json()).field).toBe("password");
    const taken = await post(setup, "/api/auth/setup-account", { username: "taken", password: PASSWORD }, grant);
    expect(taken.status).toBe(409);
    expect((await taken.json()).suggestions).toHaveLength(2);
    const reserved = await post(setup, "/api/auth/setup-account", { username: "admin", password: PASSWORD }, grant);
    expect((await reserved.json()).field).toBe("username");
  });
});

describe("enumeration safety and purposes (decision 8, SEC-3)", () => {
  it("register for an existing account: same body, no token, 'already have an account' email", async () => {
    await fullAccount();
    const tokensBefore = await prisma.emailToken.count();
    const res = await post(register, "/api/auth/register", { email: "jane@example.com" });
    const body = await res.json();
    const fresh = await (await post(register, "/api/auth/register", { email: "new@example.com" })).json();
    const strip = ({ devLink: _l, devCode: _c, ...rest }) => rest;
    expect(strip(body)).toEqual(strip(fresh));
    expect(await prisma.emailToken.count()).toBe(tokensBefore + 1); // only the new address got one
    expect(vi.mocked(sendMail).mock.calls.some(([m]) => /already have/.test(m.subject))).toBe(true);
  });

  it("forgot returns the same body for unknown and known accounts", async () => {
    await fullAccount();
    const strip = ({ devLink: _l, devCode: _c, ...rest }) => rest;
    const known = strip(await (await post(forgot, "/api/auth/forgot", { email: "jane@example.com" })).json());
    const unknown = strip(await (await post(forgot, "/api/auth/forgot", { email: "ghost@example.com" })).json());
    expect(known).toEqual(unknown);
  });

  it("a RESET token can't be redeemed at /verify and a VERIFY token can't reset", async () => {
    await fullAccount();
    const f = await (await post(forgot, "/api/auth/forgot", { email: "jane@example.com" })).json();
    const resetToken = new URL(f.devLink).searchParams.get("token");
    const asVerify = await post(verify, "/api/auth/verify", { purpose: "VERIFY_EMAIL", token: resetToken });
    expect((await asVerify.json()).error).toBe("link_invalid");
    const r = await (await post(register, "/api/auth/register", { email: "v@example.com" })).json();
    const verifyToken = new URL(r.devLink).searchParams.get("token");
    const asReset = await post(reset, "/api/auth/reset", { token: verifyToken, password: "another good passphrase" });
    expect((await asReset.json()).error).toBe("link_invalid");
    const wrongPurpose = await post(reset, "/api/auth/reset", { purpose: "VERIFY_EMAIL", token: resetToken, password: "x" });
    expect((await wrongPurpose.json()).field).toBe("purpose");
  });

  it("only the newest token for (email, purpose) works", async () => {
    const first = await (await post(register, "/api/auth/register", { email: "n@example.com" })).json();
    await post(resend, "/api/auth/resend", { email: "n@example.com", purpose: "VERIFY_EMAIL" });
    const old = new URL(first.devLink).searchParams.get("token");
    const res = await post(verify, "/api/auth/verify", { purpose: "VERIFY_EMAIL", token: old });
    expect((await res.json()).error).toBe("link_used");
  });

  it("registration closed: the same generic 200 for everyone; only an invited address gets mail (R2-18)", async () => {
    await prisma.appSetting.create({ data: { id: "app", registrationOpen: false } });
    expect((await (await config.GET(jsonRequest("/api/auth/config", { method: "GET" }))).json()).registrationOpen).toBe(false);
    const res = await post(register, "/api/auth/register", { email: "closed@example.com" });
    expect(res.status).toBe(200);
    const stranger = await res.json();
    expect(stranger.devLink).toBeUndefined();
    expect(await prisma.user.count({ where: { canonicalEmail: "closed@example.com" } })).toBe(0);
    expect(sendMail).not.toHaveBeenCalled();
    const admin = await prisma.user.create({ data: { email: "root@example.com", canonicalEmail: "root@example.com", role: "ADMIN" } });
    const { createInvitedUser } = await import("#lib/auth/accounts.js");
    await createInvitedUser({ email: "inv@example.com", actorId: admin.id });
    vi.mocked(sendMail).mockClear();
    const invited = await post(register, "/api/auth/register", { email: "inv@example.com" });
    expect(invited.status).toBe(200);
    expect(await invited.json()).toEqual(stranger);
    await new Promise((r) => setTimeout(r, 20));
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("promotes an ADMIN_EMAILS address at verification and audits it", async () => {
    process.env.ADMIN_EMAILS = " Boss@Example.com , other@example.com";
    const { user } = await fullAccount("boss", "boss@example.com");
    expect(user.isAdmin).toBe(true);
    expect(await prisma.adminAudit.count({ where: { action: "user.role", targetId: user.id } })).toBe(1);
    // Fix 2026-12-10: the self-registration $0 AI budget is dropped, so the admin default applies.
    expect((await prisma.user.findUnique({ where: { id: user.id } })).aiDailyBudgetCents).toBeNull();
  });

  it("a self-registered account that isn't promoted keeps its $0 AI budget (Brief v1 change 32)", async () => {
    process.env.ADMIN_EMAILS = "boss@example.com";
    const { user } = await fullAccount("plain", "plain@example.com");
    expect(user.isAdmin).toBe(false);
    expect((await prisma.user.findUnique({ where: { id: user.id } })).aiDailyBudgetCents).toBe(0);
  });
});

describe("codes are rate-limited and attempt-capped (SEC-4)", () => {
  it("a wrong code spends an attempt and the 6th attempt is code_locked even with the right code", async () => {
    const reg = await (await post(register, "/api/auth/register", { email: "brute@example.com" })).json();
    const wrong = reg.devCode === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i += 1) {
      const res = await post(verify, "/api/auth/verify", { purpose: "VERIFY_EMAIL", email: "brute@example.com", code: wrong });
      expect((await res.json()).error).toBe("code_invalid");
    }
    expect((await prisma.emailToken.findFirst({ where: { email: "brute@example.com" } })).attempts).toBe(5);
    const sixth = await post(verify, "/api/auth/verify", { purpose: "VERIFY_EMAIL", email: "brute@example.com", code: reg.devCode });
    expect((await sixth.json()).error).toBe("code_locked");
  });

  it("caps code attempts at 10 per email per 24 h across tokens", async () => {
    await post(register, "/api/auth/register", { email: "farm@example.com" });
    await prisma.emailToken.updateMany({ where: { email: "farm@example.com" }, data: { attempts: 4 } });
    await prisma.emailToken.create({ data: { email: "farm@example.com", purpose: "VERIFY_EMAIL", tokenHash: "x".repeat(64), attempts: 5, expiresAt: new Date(Date.now() + 60000), consumedAt: new Date() } });
    await prisma.emailToken.create({ data: { email: "farm@example.com", purpose: "VERIFY_EMAIL", tokenHash: "y".repeat(64), attempts: 1, expiresAt: new Date(Date.now() + 60000), consumedAt: new Date() } });
    const res = await post(verify, "/api/auth/verify", { purpose: "VERIFY_EMAIL", email: "farm@example.com", code: "123456" });
    expect((await res.json()).error).toBe("code_locked");
  });

  it("limits /verify to 20 per 15 minutes per IP", async () => {
    let last;
    for (let i = 0; i < 21; i += 1) last = await post(verify, "/api/auth/verify", { purpose: "VERIFY_EMAIL", token: "bad" });
    expect(last.status).toBe(429);
    expect(last.headers.get("retry-after")).toBeTruthy();
  });

  it("register is limited per mailbox across +tag variants (AHA rule 8)", async () => {
    let last;
    for (const e of ["m@example.com", "m+1@example.com", "M+2@example.com", "m+3@example.com"]) last = await post(register, "/api/auth/register", { email: e });
    expect(last.status).toBe(429);
  });
});

describe("login lockout without enumeration (SEC-5)", () => {
  it("locks after 5 failures with identical 423 behaviour for unknown identifiers", async () => {
    await fullAccount();
    const attempt = (identifier, ip) => login.POST(jsonRequest("/api/auth/login", { body: { identifier, password: "wrong password!" }, headers: { "x-real-ip": ip } }));
    for (let i = 0; i < 5; i += 1) {
      expect((await attempt("jane", `198.51.100.${i}`)).status).toBe(401);
      expect((await attempt("nobody", `198.51.101.${i}`)).status).toBe(401);
    }
    const real = await attempt("jane", "192.0.2.1");
    const fake = await attempt("nobody", "192.0.2.2");
    expect(real.status).toBe(423);
    expect(fake.status).toBe(423);
    const [r, f] = [await real.json(), await fake.json()];
    expect(Object.keys(r).sort()).toEqual(Object.keys(f).sort());
    expect(r.retryAfter).toBeGreaterThan(800);
  });

  it("a network the account signed in from before can still sign in while locked", async () => {
    await fullAccount();
    await login.POST(jsonRequest("/api/auth/login", { body: { identifier: "jane", password: PASSWORD } })); // known IP 203.0.113.x
    for (let i = 0; i < 5; i += 1) await login.POST(jsonRequest("/api/auth/login", { body: { identifier: "jane", password: "bad bad bad" }, headers: { "x-real-ip": `198.51.100.${i}` } }));
    const stranger = await login.POST(jsonRequest("/api/auth/login", { body: { identifier: "jane", password: PASSWORD }, headers: { "x-real-ip": "192.0.2.9" } }));
    expect(stranger.status).toBe(423);
    const owner = await login.POST(jsonRequest("/api/auth/login", { body: { identifier: "jane", password: PASSWORD } }));
    expect(owner.status).toBe(200);
  });

  it("account_disabled only after a correct password", async () => {
    const { user } = await fullAccount();
    await prisma.user.update({ where: { id: user.id }, data: { status: "DISABLED" } });
    expect((await post(login, "/api/auth/login", { identifier: "jane", password: "not it at all" })).status).toBe(401);
    expect((await post(login, "/api/auth/login", { identifier: "jane", password: PASSWORD })).status).toBe(403);
  });
});

describe("reset, sessions, settings", () => {
  it("reset revokes every session, clears the lockout and signs in", async () => {
    const { cookie, user } = await fullAccount();
    await prisma.user.update({ where: { id: user.id }, data: { failedLogins: 5, lockedUntil: new Date(Date.now() + 3600_000) } });
    const f = await (await post(forgot, "/api/auth/forgot", { email: "jane@example.com" })).json();
    const res = await post(reset, "/api/auth/reset", { email: "jane@example.com", code: f.devCode, password: "a brand new passphrase" });
    expect(res.status).toBe(200);
    expect((await me.GET(jsonRequest("/api/auth/me", { method: "GET", cookie }))).status).toBe(401);
    const row = await prisma.user.findUnique({ where: { id: user.id } });
    expect(row).toMatchObject({ failedLogins: 0, lockedUntil: null });
    expect((await post(login, "/api/auth/login", { identifier: "jane", password: "a brand new passphrase" })).status).toBe(200);
  });

  it("a failed policy check during reset leaves the token usable", async () => {
    await fullAccount();
    const f = await (await post(forgot, "/api/auth/forgot", { email: "jane@example.com" })).json();
    const token = new URL(f.devLink).searchParams.get("token");
    expect((await (await post(reset, "/api/auth/reset", { token, password: "short" })).json()).field).toBe("password");
    expect((await post(reset, "/api/auth/reset", { token, password: "a much better passphrase" })).status).toBe(200);
  });

  it("lists, deletes and signs out other sessions; owner-scoped", async () => {
    const { cookie } = await fullAccount();
    const second = cookieFrom(await post(login, "/api/auth/login", { identifier: "jane", password: PASSWORD }));
    const list = await (await sessions.GET(jsonRequest("/api/sessions", { method: "GET", cookie }))).json();
    expect(list.sessions).toHaveLength(2);
    expect(list.sessions.filter((s) => s.current)).toHaveLength(1);
    expect(list.sessions[0]).toMatchObject({ userAgentLabel: "Chrome on macOS", ipHint: "203.0.113.x" });
    const other = await fullAccount("mallory", "mallory@example.com");
    const theirs = list.sessions.find((s) => !s.current).id;
    expect((await sessionById.DELETE(jsonRequest(`/api/sessions/${theirs}`, { method: "DELETE", cookie: other.cookie }), params(theirs))).status).toBe(404);
    expect((await logoutOthers.POST(jsonRequest("/api/auth/logout-others", { cookie }))).status).toBe(200);
    expect((await me.GET(jsonRequest("/api/auth/me", { method: "GET", cookie: second }))).status).toBe(401);
    const out = await logout.POST(jsonRequest("/api/auth/logout", { cookie }));
    expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    expect((await me.GET(jsonRequest("/api/auth/me", { method: "GET", cookie }))).status).toBe(401);
  });

  it("PATCH /api/me validates and applyToCurrent re-issues the cookie", async () => {
    const { cookie } = await fullAccount();
    const bad = await meRoute.PATCH(jsonRequest("/api/me", { method: "PATCH", body: { sessionDays: 400 }, cookie }));
    expect((await bad.json()).field).toBe("sessionDays");
    const ok = await meRoute.PATCH(jsonRequest("/api/me", { method: "PATCH", body: { sessionDays: 7, applyToCurrent: true, displayName: "Jane", staleDays: 30, showLanguageFeedback: false }, cookie }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toMatch(/Max-Age=60[0-9]{4}/); // ~7 days
    expect((await ok.json()).user).toMatchObject({ sessionDays: 7, displayName: "Jane", staleDays: 30, showLanguageFeedback: false });
  });

  it("onboarded:true sets onboardedAt once (FE-3)", async () => {
    const { cookie } = await fullAccount();
    expect((await (await me.GET(jsonRequest("/api/auth/me", { method: "GET", cookie }))).json()).user.onboardedAt).toBeNull();
    const first = (await (await meRoute.PATCH(jsonRequest("/api/me", { method: "PATCH", body: { onboarded: true }, cookie }))).json()).user.onboardedAt;
    expect(first).toMatch(/^\d{4}-/);
    await new Promise((r) => setTimeout(r, 5));
    const second = (await (await meRoute.PATCH(jsonRequest("/api/me", { method: "PATCH", body: { onboarded: true }, cookie }))).json()).user.onboardedAt;
    expect(second).toBe(first);
    expect((await (await meRoute.PATCH(jsonRequest("/api/me", { method: "PATCH", body: { onboarded: false }, cookie }))).json()).field).toBe("onboarded");
  });

  it("password change revokes other sessions; DELETE /api/me needs DELETE and protects the last admin", async () => {
    const { cookie, user } = await fullAccount();
    const second = cookieFrom(await post(login, "/api/auth/login", { identifier: "jane", password: PASSWORD }));
    expect((await (await post(password, "/api/me/password", { current: "nope", next: "x" }, cookie)).json()).error).toBe("wrong_password");
    expect((await post(password, "/api/me/password", { current: PASSWORD, next: "an even newer passphrase" }, cookie)).status).toBe(200);
    expect((await me.GET(jsonRequest("/api/auth/me", { method: "GET", cookie: second }))).status).toBe(401);
    expect((await me.GET(jsonRequest("/api/auth/me", { method: "GET", cookie }))).status).toBe(200);

    expect((await (await meRoute.DELETE(jsonRequest("/api/me", { method: "DELETE", body: { confirm: "yes" }, cookie }))).json()).error).toBe("confirm_required");
    await prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });
    const del = (body) => meRoute.DELETE(jsonRequest("/api/me", { method: "DELETE", body, cookie }));
    // Re-authentication is required (R2-22, SEC-R1-9).
    expect(await (await del({ confirm: "DELETE" })).json()).toMatchObject({ error: "invalid_input", field: "password" });
    expect(await (await del({ confirm: "DELETE", password: "wrong one here" })).json()).toMatchObject({ error: "wrong_password", field: "password" });
    expect((await (await del({ confirm: "DELETE", password: "an even newer passphrase" })).json()).error).toBe("last_admin");
    await prisma.user.update({ where: { id: user.id }, data: { role: "USER" } });
    expect((await del({ confirm: "DELETE", password: "an even newer passphrase" })).status).toBe(200);
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.session.count()).toBe(0);
  });
});

describe("device list IP hint (BE-2)", () => {
  it.each([
    ["203.0.113.7", "203.0.113.x"],
    ["::ffff:198.51.100.20", "198.51.100.x"],
    ["2001:db8:abcd:12::1", "2001:db8:abcd::/48"],
    ["::1", "this device (local)"],
    ["127.0.0.1", "this device (local)"],
    ["not-an-ip", null],
  ])("%s → %s", async (ip, hint) => {
    const { ipHintFor } = await import("#lib/auth/sessions.js");
    expect(ipHintFor(ip)).toBe(hint);
  });

  it("a localhost sign-in is listed as this device", async () => {
    const { cookie } = await fullAccount();
    await post(login, "/api/auth/login", { identifier: "jane", password: PASSWORD });
    const local = await login.POST(jsonRequest("/api/auth/login", { body: { identifier: "jane", password: PASSWORD }, headers: { "x-real-ip": "::1" } }));
    expect(local.status).toBe(200);
    const list = await (await sessions.GET(jsonRequest("/api/sessions", { method: "GET", cookie }))).json();
    expect(list.sessions.map((s) => s.ipHint)).toContain("this device (local)");
  });
});

describe("CSRF and malformed bodies", () => {
  it("a cross-site, null or missing Origin is 403 on every non-GET route", async () => {
    const routes = [[register, "/api/auth/register"], [login, "/api/auth/login"], [logout, "/api/auth/logout"], [verify, "/api/auth/verify"]];
    for (const [route, url] of routes) {
      for (const origin of ["https://evil.example", "null"]) {
        const res = await route.POST(jsonRequest(url, { body: {}, headers: { origin } }));
        expect(res.status).toBe(403);
      }
      const req = new Request(`http://localhost:3000${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      expect((await route.POST(req)).status).toBe(403);
      const sameOrigin = new Request(`http://localhost:3000${url}`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{}" });
      expect((await route.POST(sameOrigin)).status).not.toBe(403);
    }
  });

  it.each(["{not json", "", "null", "[]", "42"])("register/login/verify with body %p are 400, never 500", async (body) => {
    for (const [route, url] of [[register, "/api/auth/register"], [login, "/api/auth/login"], [verify, "/api/auth/verify"], [forgot, "/api/auth/forgot"], [reset, "/api/auth/reset"]]) {
      const res = await route.POST(jsonRequest(url, { body }));
      expect(res.status).toBe(400);
    }
  });

  it("a NUL in a field is 400, not 500 (AHA rule 15)", async () => {
    const res = await post(register, "/api/auth/register", { email: "a\u0000b@example.com" });
    expect(res.status).toBe(400);
  });
});
