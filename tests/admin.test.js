// Admin portal APIs, zero-admin protection, invites, health, work polling and the platform routes.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("#lib/mailer.js", async (importOriginal) => ({ ...(await importOriginal()), sendMail: vi.fn(async () => ({ delivered: true })) }));
vi.mock("#lib/alerts.js", () => ({ alertError: vi.fn(async () => ({})), alertEvent: vi.fn(async () => ({})) }));

const prisma = (await import("#lib/db.js")).default;
const { _resetRateLimits } = await import("#lib/rate-limit.js");
const { createSession } = await import("#lib/auth/sessions.js");
const { updateUserAsAdmin } = await import("#lib/admin/users.js");
const { enqueue } = await import("#lib/jobs/queue.js");
const { jsonRequest, cookieFrom, snapshotEnv, authEnv, resetDatabase } = await import("./platform-helpers.js");
const r = {
  overview: await import("../src/app/api/admin/overview/route.js"),
  users: await import("../src/app/api/admin/users/route.js"),
  user: await import("../src/app/api/admin/users/[id]/route.js"),
  invite: await import("../src/app/api/admin/users/[id]/invite/route.js"),
  revoke: await import("../src/app/api/admin/users/[id]/revoke-invite/route.js"),
  reset: await import("../src/app/api/admin/users/[id]/reset/route.js"),
  settings: await import("../src/app/api/admin/settings/route.js"),
  diagnostics: await import("../src/app/api/admin/diagnostics/route.js"),
  infrastructure: await import("../src/app/api/admin/infrastructure/route.js"),
  logs: await import("../src/app/api/admin/logs/route.js"),
  resolve: await import("../src/app/api/admin/logs/[id]/resolve/route.js"),
  work: await import("../src/app/api/admin/work/route.js"),
  workRetry: await import("../src/app/api/admin/work/[id]/retry/route.js"),
  workCancel: await import("../src/app/api/admin/work/[id]/cancel/route.js"),
  checkRuns: await import("../src/app/api/admin/check-runs/route.js"),
  checkRun: await import("../src/app/api/admin/check-runs/[id]/route.js"),
  sources: await import("../src/app/api/admin/sources/route.js"),
  sourcePatch: await import("../src/app/api/admin/sources/[id]/route.js"),
  rerun: await import("../src/app/api/admin/check-runs/[id]/rerun-failed/route.js"),
  aiCalls: await import("../src/app/api/admin/ai-calls/route.js"),
  verify: await import("../src/app/api/auth/verify/route.js"),
  setup: await import("../src/app/api/auth/setup-account/route.js"),
  register: await import("../src/app/api/auth/register/route.js"),
  workGet: await import("../src/app/api/work/[id]/route.js"),
  workCancelUser: await import("../src/app/api/work/[id]/cancel/route.js"),
  health: await import("../src/app/api/health/route.js"),
  clientError: await import("../src/app/api/client-error/route.js"),
  catchAll: await import("../src/app/api/[...catchall]/route.js"),
};

let restore;
beforeEach(async () => {
  restore = snapshotEnv();
  authEnv();
  _resetRateLimits();
  await resetDatabase();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  restore();
  vi.restoreAllMocks();
});

const params = (id) => ({ params: Promise.resolve({ id }) });
let n = 0;
async function account(role = "USER") {
  n += 1;
  const user = await prisma.user.create({ data: { email: `u${n}@example.com`, canonicalEmail: `u${n}@example.com`, username: `user${n}`, passwordHash: "scrypt$x", role, emailVerifiedAt: new Date() } });
  const { token } = await createSession(user.id, { days: 1 });
  return { user, cookie: `cp_session=${token}` };
}
const get = (route, url, cookie, p) => route.GET(jsonRequest(url, { method: "GET", cookie }), p);

describe("admin guards", () => {
  it("401 without a session, 403 for a non-admin, 200 for an admin", async () => {
    expect((await get(r.overview, "/api/admin/overview")).status).toBe(401);
    const user = await account();
    expect((await get(r.overview, "/api/admin/overview", user.cookie)).status).toBe(403);
    const admin = await account("ADMIN");
    const res = await get(r.overview, "/api/admin/overview", admin.cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.headline.status).toBe("act_now"); // the worker has never reported in
    expect(Array.isArray(body.findings)).toBe(true);
    for (const key of ["todayRun", "worker", "queue", "aiCalls", "users", "logs"]) expect(body[key]).toBeDefined();
  });

  it("every admin read route answers 200 for an admin", async () => {
    const admin = await account("ADMIN");
    for (const [route, url] of [[r.users, "/api/admin/users"], [r.settings, "/api/admin/settings"], [r.diagnostics, "/api/admin/diagnostics"], [r.infrastructure, "/api/admin/infrastructure"], [r.logs, "/api/admin/logs"], [r.work, "/api/admin/work"], [r.checkRuns, "/api/admin/check-runs"], [r.sources, "/api/admin/sources"], [r.aiCalls, "/api/admin/ai-calls"]]) {
      const res = await get(route, url, admin.cookie);
      expect(res.status, url).toBe(200);
    }
    expect((await get(r.checkRun, "/api/admin/check-runs/nope", admin.cookie, params("nope"))).status).toBe(404);
  });

  it("infrastructure never returns secret values", async () => {
    const admin = await account("ADMIN");
    const text = await (await get(r.infrastructure, "/api/admin/infrastructure", admin.cookie)).text();
    expect(text).not.toContain(process.env.SESSION_SECRET);
    expect(text).toContain('"name":"SESSION_SECRET"');
  });
});

describe("zero-admin protection (Brief v1 change 14)", () => {
  it("refuses to demote, disable or leave no active admin; concurrent mutual demotion leaves one", async () => {
    const a = await account("ADMIN");
    const res = await r.user.PATCH(jsonRequest(`/api/admin/users/${a.user.id}`, { method: "PATCH", body: { role: "USER" }, cookie: a.cookie }), params(a.user.id));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("last_admin");
    const b = await account("ADMIN");
    const results = await Promise.all([
      updateUserAsAdmin({ targetId: a.user.id, actorId: b.user.id, role: "USER" }),
      updateUserAsAdmin({ targetId: b.user.id, actorId: a.user.id, status: "DISABLED" }),
    ]);
    expect(results.map((x) => x.ok).sort()).toEqual([false, true]);
    expect(await prisma.user.count({ where: { role: "ADMIN", status: "ACTIVE" } })).toBe(1);
  });

  it("making a self-registered user admin drops their $0 starting AI budget, unless the request sets one (2026-12-10)", async () => {
    const admin = await account("ADMIN");
    const a = await account();
    const b = await account();
    await prisma.user.updateMany({ where: { id: { in: [a.user.id, b.user.id] } }, data: { selfRegistered: true, aiDailyBudgetCents: 0 } });
    expect((await updateUserAsAdmin({ targetId: a.user.id, actorId: admin.user.id, role: "ADMIN" })).user.aiDailyBudgetCents).toBeNull();
    expect((await updateUserAsAdmin({ targetId: b.user.id, actorId: admin.user.id, role: "ADMIN", aiDailyBudgetCents: 0 })).user.aiDailyBudgetCents).toBe(0);
  });

  it("disabling revokes sessions, and every change is audited", async () => {
    const admin = await account("ADMIN");
    const victim = await account();
    const res = await r.user.PATCH(jsonRequest(`/api/admin/users/${victim.user.id}`, { method: "PATCH", body: { status: "DISABLED", aiDailyBudgetCents: 300 }, cookie: admin.cookie }), params(victim.user.id));
    expect(res.status).toBe(200);
    expect(await prisma.session.count({ where: { userId: victim.user.id, revokedAt: null } })).toBe(0);
    const actions = (await prisma.adminAudit.findMany({ where: { targetId: victim.user.id } })).map((a) => a.action).sort();
    expect(actions).toEqual(["user.budget", "user.status"]);
    const bad = await r.user.PATCH(jsonRequest(`/api/admin/users/${victim.user.id}`, { method: "PATCH", body: { aiDailyBudgetCents: -1 }, cookie: admin.cookie }), params(victim.user.id));
    expect((await bad.json()).field).toBe("aiDailyBudgetCents");
  });
});

describe("invites (plan §7.2)", () => {
  it("create → INVITE verify → setup; resend replaces the link; revoke stops it", async () => {
    const admin = await account("ADMIN");
    const created = await r.users.POST(jsonRequest("/api/admin/users", { body: { email: "New.Person@Example.com" }, cookie: admin.cookie }));
    expect(created.status).toBe(201);
    const body = await created.json();
    expect(body.devLink).toContain("purpose=INVITE");
    const userId = body.user.id;
    expect((await prisma.user.findUnique({ where: { id: userId } })).aiDailyBudgetCents).toBeNull(); // env default, not $0
    expect((await r.users.POST(jsonRequest("/api/admin/users", { body: { email: "new.person@example.com" }, cookie: admin.cookie }))).status).toBe(409);

    const again = await (await r.invite.POST(jsonRequest(`/api/admin/users/${userId}/invite`, { cookie: admin.cookie }), params(userId))).json();
    const oldToken = new URL(body.devLink).searchParams.get("token");
    expect((await (await r.verify.POST(jsonRequest("/api/auth/verify", { body: { purpose: "INVITE", token: oldToken } }))).json()).error).toBe("link_used");
    // The INVITE code is not accepted as a VERIFY_EMAIL code (ENG-6).
    expect((await (await r.verify.POST(jsonRequest("/api/auth/verify", { body: { purpose: "VERIFY_EMAIL", email: "new.person@example.com", code: again.devCode } }))).json()).error).toBe("code_invalid");
    const ok = await r.verify.POST(jsonRequest("/api/auth/verify", { body: { purpose: "INVITE", email: "new.person@example.com", code: again.devCode } }));
    expect(ok.status).toBe(200);
    const setup = await r.setup.POST(jsonRequest("/api/auth/setup-account", { body: { username: "newperson", password: "a perfectly fine passphrase" }, cookie: cookieFrom(ok) }));
    expect(setup.status).toBe(200);
    expect((await r.revoke.POST(jsonRequest(`/api/admin/users/${userId}/revoke-invite`, { cookie: admin.cookie }), params(userId))).status).toBe(409);
    expect((await r.reset.POST(jsonRequest(`/api/admin/users/${userId}/reset`, { cookie: admin.cookie }), params(userId))).status).toBe(200);
  });

  it("resend with purpose INVITE re-issues a pending invite only (FE-6)", async () => {
    const resend = await import("../src/app/api/auth/resend/route.js");
    const admin = await account("ADMIN");
    const created = await (await r.users.POST(jsonRequest("/api/admin/users", { body: { email: "inv@example.com" }, cookie: admin.cookie }))).json();
    const again = await (await resend.POST(jsonRequest("/api/auth/resend", { body: { email: "inv@example.com", purpose: "INVITE" } }))).json();
    expect(again).toMatchObject({ ok: true, purpose: "INVITE" });
    expect(again.devLink).toContain("purpose=INVITE");
    const old = new URL(created.devLink).searchParams.get("token");
    expect((await (await r.verify.POST(jsonRequest("/api/auth/verify", { body: { purpose: "INVITE", token: old } }))).json()).error).toBe("link_used");
    const none = await (await resend.POST(jsonRequest("/api/auth/resend", { body: { email: "nobody@example.com", purpose: "INVITE" } }))).json();
    const strip = ({ devLink: _l, devCode: _c, ...rest }) => rest;
    expect(strip(none)).toEqual(strip(again));
    expect(none.devLink).toBeUndefined();
  });

  it("resend INVITE for a self-registered address that was never invited sends nothing (BE-1)", async () => {
    const resend = await import("../src/app/api/auth/resend/route.js");
    await r.register.POST(jsonRequest("/api/auth/register", { body: { email: "self@example.com" } }));
    const before = await prisma.emailToken.count({ where: { email: "self@example.com" } });
    const res = await resend.POST(jsonRequest("/api/auth/resend", { body: { email: "self@example.com", purpose: "INVITE" } }));
    expect(res.status).toBe(200);
    expect((await res.json()).devLink).toBeUndefined();
    expect(await prisma.emailToken.count({ where: { email: "self@example.com" } })).toBe(before);
    expect(await prisma.emailToken.count({ where: { purpose: "INVITE" } })).toBe(0);
  });

  it("registration closed still lets an invited address register", async () => {
    const admin = await account("ADMIN");
    await r.settings.PATCH(jsonRequest("/api/admin/settings", { method: "PATCH", body: { registrationOpen: false }, cookie: admin.cookie }));
    expect(await prisma.adminAudit.count({ where: { action: "registration.toggle" } })).toBe(1);
    // R2-18: the same generic 200 for everyone; a stranger gets no account and no token.
    expect((await r.register.POST(jsonRequest("/api/auth/register", { body: { email: "stranger@example.com" } }))).status).toBe(200);
    expect(await prisma.emailToken.count({ where: { email: "stranger@example.com" } })).toBe(0);
    await r.users.POST(jsonRequest("/api/admin/users", { body: { email: "invited@example.com" }, cookie: admin.cookie }));
    expect((await r.register.POST(jsonRequest("/api/auth/register", { body: { email: "invited@example.com" } }))).status).toBe(200);
    expect(await prisma.emailToken.count({ where: { email: "invited@example.com", purpose: "INVITE", consumedAt: null } })).toBe(1);
  });
});

describe("logs and work admin", () => {
  it("resolve hides an entry and a recurrence shows it again", async () => {
    const admin = await account("ADMIN");
    const entry = await prisma.logEntry.create({ data: { level: "ERROR", source: "api", message: "Boom", fingerprint: "f1" } });
    await r.resolve.POST(jsonRequest(`/api/admin/logs/${entry.id}/resolve`, { cookie: admin.cookie }), params(entry.id));
    const hidden = await (await get(r.logs, "/api/admin/logs", admin.cookie)).json();
    expect(hidden).toMatchObject({ entries: [], resolvedCount: 1 });
    const { logger } = await import("#lib/logger.js");
    await logger.error("api", "Boom");
    expect((await (await get(r.logs, "/api/admin/logs", admin.cookie)).json()).entries).toHaveLength(1);
  });

  it("cancel and retry any item; GET /api/work/:id is owner-scoped", async () => {
    const admin = await account("ADMIN");
    const owner = await account();
    const stranger = await account();
    const { id } = await enqueue("source.probe", { url: "x" }, { requestedById: owner.user.id });
    expect((await get(r.workGet, `/api/work/${id}`, stranger.cookie, params(id))).status).toBe(404);
    expect(await (await get(r.workGet, `/api/work/${id}`, owner.cookie, params(id))).json()).toEqual({ status: "QUEUED", type: "source.probe" });
    expect((await r.workCancelUser.POST(jsonRequest(`/api/work/${id}/cancel`, { cookie: stranger.cookie }), params(id))).status).toBe(404);
    expect((await r.workCancel.POST(jsonRequest(`/api/admin/work/${id}/cancel`, { cookie: admin.cookie }), params(id))).status).toBe(200);
    expect((await (await get(r.workGet, `/api/work/${id}`, owner.cookie, params(id))).json()).error.code).toBe("work_cancelled");
    expect((await r.workRetry.POST(jsonRequest(`/api/admin/work/${id}/retry`, { cookie: admin.cookie }), params(id))).status).toBe(200);
    expect((await (await get(r.workGet, `/api/work/${id}`, owner.cookie, params(id))).json()).status).toBe("QUEUED");
  });
});

describe("admin source pause and re-run failed (FE-10)", () => {
  async function seedRun() {
    const company = await prisma.company.create({ data: { name: "Acme", normalizedName: "acme" } });
    const mk = (i) => prisma.companySource.create({ data: { companyId: company.id, url: `https://boards.greenhouse.io/x${i}`, platform: "GREENHOUSE", platformKey: `x${i}` } });
    const [failed, suspicious, ok, paused] = [await mk(1), await mk(2), await mk(3), await mk(4)];
    const run = await prisma.checkRun.create({ data: { trigger: "SCHEDULED", scheduleKey: "daily:2027-01-01", localDate: "2027-01-01", status: "DONE" } });
    for (const [s, outcome] of [[failed, "FAILED"], [suspicious, "SUSPICIOUS"], [ok, "OK"], [paused, "FAILED"]]) await prisma.sourceCheck.create({ data: { runId: run.id, sourceId: s.id, outcome } });
    return { run, failed, suspicious, ok, paused };
  }

  it("pauses globally with an audit row, and re-runs only failed/suspicious unpaused sources", async () => {
    const admin = await account("ADMIN");
    const { run, failed, suspicious, paused } = await seedRun();
    const user = await account();
    expect((await r.sourcePatch.PATCH(jsonRequest(`/api/admin/sources/${paused.id}`, { method: "PATCH", body: { paused: true }, cookie: user.cookie }), params(paused.id))).status).toBe(403);
    const res = await r.sourcePatch.PATCH(jsonRequest(`/api/admin/sources/${paused.id}`, { method: "PATCH", body: { paused: true }, cookie: admin.cookie }), params(paused.id));
    expect((await res.json()).source.adminPausedAt).toBeTruthy();
    expect(await prisma.adminAudit.count({ where: { action: "source.pause", targetId: paused.id } })).toBe(1);

    const rerun = await r.rerun.POST(jsonRequest(`/api/admin/check-runs/${run.id}/rerun-failed`, { cookie: admin.cookie }), params(run.id));
    expect(rerun.status).toBe(202);
    const body = await rerun.json();
    expect(body).toMatchObject({ ok: true, sources: 2, skippedPaused: 1 });
    const fresh = await prisma.checkRun.findUnique({ where: { id: body.checkRunId } });
    expect(fresh).toMatchObject({ trigger: "MANUAL", requestedById: admin.user.id, sourcesTotal: 2 });
    const items = await prisma.workItem.findMany({ where: { type: "source.check" } });
    expect(items.map((i) => i.payload.sourceId).sort()).toEqual([failed.id, suspicious.id].sort());
    expect(await prisma.adminAudit.count({ where: { action: "run.rerun_failed" } })).toBe(1);
    expect((await r.rerun.POST(jsonRequest("/api/admin/check-runs/nope/rerun-failed", { cookie: admin.cookie }), params("nope"))).status).toBe(404);
  });
  it("R2-13: search by company, error meaning, redacted detail, last checks; GET one source (403 for users)", async () => {
    const admin = await account("ADMIN");
    const { failed, run } = await seedRun();
    await prisma.companySource.update({ where: { id: failed.id }, data: { lastErrorCode: "timeout", lastErrorDetail: "timed out for jane@example.com" } });
    await prisma.sourceCheck.updateMany({ where: { sourceId: failed.id }, data: { errorCode: "timeout", httpStatus: 504 } });
    const list = await (await get(r.sources, "/api/admin/sources?q=acm", admin.cookie)).json();
    const row = list.sources.find((x) => x.id === failed.id);
    expect(row).toMatchObject({ lastErrorCode: "timeout", httpStatus: 504, lastRunId: run.id });
    expect(row.adminHint).toMatch(/deadline/);
    expect(row.lastErrorDetail).not.toContain("jane@example.com");
    expect(row.lastChecks).toHaveLength(1);
    expect((await (await get(r.sources, "/api/admin/sources?q=nomatch", admin.cookie)).json()).sources).toEqual([]);
    const one = await get(r.sourcePatch, `/api/admin/sources/${failed.id}`, admin.cookie, params(failed.id));
    expect(one.status).toBe(200);
    expect(await one.json()).toMatchObject({ source: { id: failed.id, adminHint: expect.any(String) }, checks: [expect.objectContaining({ runId: run.id, outcome: "FAILED" })] });
    const user = await account();
    expect((await get(r.sourcePatch, `/api/admin/sources/${failed.id}`, user.cookie, params(failed.id))).status).toBe(403);
    expect((await get(r.sourcePatch, "/api/admin/sources/nope", admin.cookie, params("nope"))).status).toBe(404);
  });
});

describe("GET /api/health (plan §21)", () => {
  it("200 degraded when the worker has never reported in, ok with a fresh heartbeat", async () => {
    const first = await r.health.GET();
    expect(first.status).toBe(200);
    expect((await first.json()).status).toBe("degraded");
    await prisma.workerHeartbeat.create({ data: { id: "w", seenAt: new Date(), version: "v1" } });
    const res = await r.health.GET(jsonRequest("/api/health", { method: "GET" }));
    const body = await res.json();
    expect(body.checks).toMatchObject({ database: "ok", worker: "ok" });
    expect(body.warnings).not.toContain("worker_never_seen");
  });

  it("degraded while the worker waits for migrations or its heartbeat is stale", async () => {
    await prisma.workerHeartbeat.create({ data: { id: "w", seenAt: new Date(), version: "waiting_for_migrations" } });
    expect((await (await r.health.GET(jsonRequest("/api/health", { method: "GET" }))).json()).warnings).toContain("worker_waiting_for_migrations");
    await prisma.workerHeartbeat.update({ where: { id: "w" }, data: { seenAt: new Date(Date.now() - 10 * 60_000), version: "v1" } });
    expect((await (await r.health.GET(jsonRequest("/api/health", { method: "GET" }))).json()).warnings).toContain("worker_heartbeat_stale");
  });

  it("503 for a missing or placeholder secret; production hides the detail from non-admins", async () => {
    process.env.SESSION_SECRET = "replace-with-openssl-rand-hex-32";
    const res = await r.health.GET(jsonRequest("/api/health", { method: "GET" }));
    expect(res.status).toBe(503);
    expect((await res.json()).fatal).toContain("placeholder_session_secret");
    process.env.SESSION_SECRET = "s".repeat(64);
    process.env.NODE_ENV = "production";
    process.env.BASE_URL = "https://careerplans.example.com";
    const prod = await (await r.health.GET(jsonRequest("/api/health", { method: "GET" }))).json();
    expect(Object.keys(prod).sort()).toEqual(["status", "timestamp"]);
  });
});

describe("diagnostics (plan §21)", () => {
  it("flags a daily run that hasn't started after 06:30 and a platform that broke", async () => {
    const { getFindings } = await import("#lib/admin/diagnostics.js");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-12T15:00:00Z")); // 07:00 PST
    try {
      const codes = (await getFindings()).map((f) => f.code);
      expect(codes).toContain("daily_run_not_started");
      expect(codes).toContain("worker_never_seen");
      const company = await prisma.company.create({ data: { name: "Acme", normalizedName: "acme" } });
      const run = await prisma.checkRun.create({ data: { trigger: "SCHEDULED", scheduleKey: "daily:2027-01-12", localDate: "2027-01-12", sourcesTotal: 4, sourcesFailed: 3 } });
      for (let i = 0; i < 3; i += 1) {
        const s = await prisma.companySource.create({ data: { companyId: company.id, url: `https://boards.greenhouse.io/acme${i}`, platform: "GREENHOUSE", platformKey: `acme${i}` } });
        await prisma.sourceCheck.create({ data: { runId: run.id, sourceId: s.id, outcome: "FAILED", errorCode: "platform_changed" } });
      }
      const after = await getFindings();
      expect(after.map((f) => f.code)).toEqual(expect.arrayContaining(["daily_run_mostly_failed", "platform_adapter_broken"]));
      expect(after.map((f) => f.code)).not.toContain("daily_run_not_started");
      for (const f of after) expect(f.remediation).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("client-error and the JSON 404", () => {
  it("logs a capped, redacted client report with source client and answers 204", async () => {
    const res = await r.clientError.POST(jsonRequest("/api/client-error", { body: { message: "x".repeat(900), stack: "y".repeat(5000), url: "https://localhost:3000/verify?token=secret", kind: "render" } }));
    expect(res.status).toBe(204);
    const entry = await prisma.logEntry.findFirst({ where: { source: "client" } });
    expect(entry.message).toBe("Client render error");
    const detail = JSON.parse(entry.detail);
    expect(detail.message).toHaveLength(500);
    expect(detail.stack).toHaveLength(4000);
    expect(detail.path).toBe("/verify");
    expect((await r.clientError.POST(jsonRequest("/api/client-error", { body: {}, headers: { origin: "https://evil.example" } }))).status).toBe(403);
  });

  it("unknown /api routes are JSON 404s for every method", async () => {
    for (const m of ["GET", "POST", "DELETE"]) {
      const res = await r.catchAll[m]();
      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe("not_found");
    }
  });
});
