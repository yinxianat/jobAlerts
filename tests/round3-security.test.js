// Round-3 security fixes (R3-2 SEC-R2-1, R3-6 SEC-R2-4), against the real routes and test DB.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("#lib/mailer.js", async (importOriginal) => ({ ...(await importOriginal()), sendMail: vi.fn(async () => ({ delivered: true })) }));
vi.mock("#lib/alerts.js", () => ({ alertError: vi.fn(async () => ({})), alertEvent: vi.fn(async () => ({})) }));

const prisma = (await import("#lib/db.js")).default;
const { _resetRateLimits } = await import("#lib/rate-limit.js");
const { _resetDecoys } = await import("#lib/auth/tokens.js");
const { jsonRequest, cookieFrom, snapshotEnv, authEnv, resetDatabase } = await import("./platform-helpers.js");
const register = await import("../src/app/api/auth/register/route.js");
const verify = await import("../src/app/api/auth/verify/route.js");
const setup = await import("../src/app/api/auth/setup-account/route.js");
const forgot = await import("../src/app/api/auth/forgot/route.js");
const reset = await import("../src/app/api/auth/reset/route.js");
const me = await import("../src/app/api/me/route.js");
const mePassword = await import("../src/app/api/me/password/route.js");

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

const post = (route, url, body, { cookie } = {}) => route.POST(jsonRequest(url, { body, cookie }));

async function account(username, email) {
  const reg = await (await post(register, "/api/auth/register", { email })).json();
  const token = new URL(reg.devLink).searchParams.get("token");
  const grant = cookieFrom(await post(verify, "/api/auth/verify", { purpose: "VERIFY_EMAIL", token }));
  const res = await post(setup, "/api/auth/setup-account", { username, password: PASSWORD }, { cookie: grant });
  expect(res.status).toBe(200);
  return { cookie: cookieFrom(res), user: (await res.json()).user };
}

describe("R3-2 the decoy code counter keeps the 24 h cap (SEC-R2-1)", () => {
  it("3 forgot requests and 11 wrong codes give identical bodies for a real and an unknown email", async () => {
    await account("real", "real@example.com");
    const sequence = [5, 5, 1]; // wrong codes after each forgot: 11 in total
    const bodies = { real: [], ghost: [] };
    for (const [who, email] of [["real", "real@example.com"], ["ghost", "ghost@example.com"]]) {
      _resetRateLimits(); // the per-IP limit is shared; an attacker rotates IPs
      for (const n of sequence) {
        expect((await post(forgot, "/api/auth/forgot", { email })).status).toBe(200);
        for (let i = 0; i < n; i += 1) {
          const res = await post(reset, "/api/auth/reset", { email, code: "000000", password: "another good passphrase" });
          bodies[who].push([res.status, await res.json()]);
        }
      }
    }
    // A real code could be 000000 by chance; that 1-in-a-million run proves nothing.
    if (bodies.real.some(([status]) => status === 200)) return;
    expect(bodies.ghost).toEqual(bodies.real);
    expect(bodies.real.at(-1)[1].error).toBe("code_locked"); // 10 a day across tokens
    expect(bodies.real[9][1]).toMatchObject({ error: "code_invalid", attemptsLeft: 0 });
  });
});

describe("R3-6 wrong current passwords with a session count toward the lockout (SEC-R2-4)", () => {
  const changePw = (cookie, current) => mePassword.POST(jsonRequest("/api/me/password", { body: { current, next: "a brand new passphrase" }, cookie }));
  const deleteMe = (cookie, password) => me.DELETE(jsonRequest("/api/me", { method: "DELETE", body: { confirm: "DELETE", password }, cookie }));

  it("each wrong password on either route adds to failedLogins; the 5th locks the account; then 429 per user", async () => {
    const { cookie, user } = await account("victim", "victim@example.com");
    for (let i = 0; i < 3; i += 1) expect((await changePw(cookie, "not the password")).status).toBe(400);
    for (let i = 0; i < 2; i += 1) expect((await deleteMe(cookie, "not the password")).status).toBe(400);
    const row = await prisma.user.findUnique({ where: { id: user.id } });
    expect(row.failedLogins).toBe(5);
    expect(row.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
    const sixth = await changePw(cookie, PASSWORD);
    expect(sixth.status).toBe(429);
    expect((await sixth.json()).error).toBe("rate_limited");
    expect((await deleteMe(cookie, PASSWORD)).status).toBe(429);
    expect(await prisma.user.findUnique({ where: { id: user.id } })).not.toBeNull();
  });

  it("the right password still works after a few mistakes", async () => {
    const { cookie, user } = await account("typo", "typo@example.com");
    for (let i = 0; i < 4; i += 1) expect((await changePw(cookie, "not the password")).status).toBe(400);
    expect((await prisma.user.findUnique({ where: { id: user.id } })).failedLogins).toBe(4);
    expect((await changePw(cookie, PASSWORD)).status).toBe(200);
    expect((await prisma.user.findUnique({ where: { id: user.id } })).failedLogins).toBe(0);
  });
});
