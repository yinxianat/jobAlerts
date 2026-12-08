// Route tests for the Features API: 401 without a session, owner scoping (404 for other users'
// ids), validation, and the main flows. Real test DB; only the session guard is stubbed.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/auth/guards.js", async () => {
  const { default: prisma } = await import("#lib/db.js");
  return {
    requireUser: async (request) => {
      const id = request.headers.get("x-test-user");
      const user = id ? await prisma.user.findUnique({ where: { id } }) : null;
      if (!user) return { response: Response.json({ error: "unauthenticated", message: "Your session has ended. Sign in again." }, { status: 401 }) };
      return { user, session: { id: "s", scope: "full" } };
    },
  };
});

import { _resetRateLimits } from "#lib/rate-limit.js";
import { makeSource, makeUser, prisma, resetDb, watch } from "./support/db.js";
import { localDate as todayLocalDate } from "#lib/time.js";
import * as profileRoute from "@/app/api/profile/route.js";
import * as probeRoute from "@/app/api/sources/probe/route.js";
import * as companiesRoute from "@/app/api/companies/route.js";
import * as companyRoute from "@/app/api/companies/[id]/route.js";
import * as companyWatchRoute from "@/app/api/companies/[id]/watch/route.js";
import * as postingsRoute from "@/app/api/companies/[id]/postings/route.js";
import * as companySourcesRoute from "@/app/api/companies/[id]/sources/route.js";
import * as sourceWatchRoute from "@/app/api/sources/[id]/watch/route.js";
import * as retryRoute from "@/app/api/sources/[id]/retry/route.js";
import * as acceptDropRoute from "@/app/api/sources/[id]/accept-drop/route.js";
import * as dismissRoute from "@/app/api/sources/[id]/dismiss-flag/route.js";
import * as replaceRoute from "@/app/api/sources/[id]/replace/route.js";
import * as checkRunsRoute from "@/app/api/check-runs/route.js";
import * as checkRunRoute from "@/app/api/check-runs/[id]/route.js";
import * as todayRoute from "@/app/api/today/route.js";
import * as markSeenRoute from "@/app/api/today/mark-seen/route.js";
import * as jobsRoute from "@/app/api/jobs/route.js";
import * as jobRoute from "@/app/api/jobs/[id]/route.js";

const ORIGIN = "http://localhost:3000";
function req(method, path, { user, body } = {}) {
  const headers = { "content-type": "application/json", origin: ORIGIN };
  if (user) headers["x-test-user"] = user.id;
  return new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const call = async (handler, method, path, opts = {}) => {
  const res = await handler(req(method, path, opts), { params: Promise.resolve(opts.params ?? {}) });
  return { status: res.status, body: await res.json() };
};
async function probeItem(user, result) {
  return prisma.workItem.create({ data: { type: "source.probe", payload: { url: "https://x" }, status: "DONE", requestedById: user.id, resultJson: result } });
}
const okProbe = (key = "acme") => ({ ok: true, platform: "GREENHOUSE", platformKey: key, canonicalUrl: `https://job-boards.greenhouse.io/${key}`, companyNameGuess: "Acme", jobCount: 3, sampleTitles: [] });
async function matchFor(user, source, extra = {}) {
  const posting = await prisma.jobPosting.create({ data: { sourceId: source.id, externalId: `e${Math.random()}`, title: "Software Engineer", url: "https://x/1", contentHash: "h", ...extra.posting } });
  return prisma.jobMatch.create({ data: { userId: user.id, postingId: posting.id, score: 80, reasons: [], profileHash: "", ...extra.match } });
}

beforeEach(async () => {
  await resetDb();
  _resetRateLimits();
});

describe("401 without a session on every route", () => {
  const cases = [
    [profileRoute.GET, "GET"], [profileRoute.PUT, "PUT"], [probeRoute.POST, "POST"], [companiesRoute.GET, "GET"], [companiesRoute.POST, "POST"],
    [companyRoute.GET, "GET"], [companyWatchRoute.PATCH, "PATCH"], [companyWatchRoute.DELETE, "DELETE"], [postingsRoute.GET, "GET"],
    [sourceWatchRoute.PATCH, "PATCH"], [sourceWatchRoute.DELETE, "DELETE"], [retryRoute.POST, "POST"], [acceptDropRoute.POST, "POST"],
    [dismissRoute.POST, "POST"], [replaceRoute.POST, "POST"], [checkRunsRoute.POST, "POST"], [checkRunRoute.GET, "GET"], [todayRoute.GET, "GET"],
    [markSeenRoute.POST, "POST"], [jobsRoute.GET, "GET"], [jobRoute.GET, "GET"], [jobRoute.PATCH, "PATCH"],
  ];
  it.each(cases.map((c, i) => [i, ...c]))("case %i", async (_i, handler, method) => {
    const r = await call(handler, method, "/api/x", { body: method === "GET" ? undefined : {}, params: { id: "x" } });
    expect(r.status).toBe(401);
    expect(r.body.error).toBe("unauthenticated");
  });

  it("a cross-site write is refused before auth (403)", async () => {
    const u = await makeUser();
    const res = await markSeenRoute.POST(new Request(`${ORIGIN}/api/today/mark-seen`, { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json", "x-test-user": u.id }, body: "{}" }), { params: Promise.resolve({}) });
    expect(res.status).toBe(403);
  });
});

describe("owner scoping: another user's ids are 404", () => {
  it("companies, sources, jobs, check runs", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const { source, company } = await makeSource();
    await watch(a, source);
    const m = await matchFor(a, source);
    const run = await prisma.checkRun.create({ data: { trigger: "MANUAL", requestedById: a.id, localDate: "2027-01-01" } });
    for (const [h, method, body] of [[companyRoute.GET, "GET"], [companyWatchRoute.PATCH, "PATCH", { isTarget: true }], [companyWatchRoute.DELETE, "DELETE"], [postingsRoute.GET, "GET"]]) {
      expect((await call(h, method, "/x", { user: b, body, params: { id: company.id } })).status).toBe(404);
    }
    for (const [h, method, body] of [[sourceWatchRoute.PATCH, "PATCH", { paused: true }], [sourceWatchRoute.DELETE, "DELETE"], [retryRoute.POST, "POST", {}], [acceptDropRoute.POST, "POST", {}], [dismissRoute.POST, "POST", {}]]) {
      expect((await call(h, method, "/x", { user: b, body, params: { id: source.id } })).status).toBe(404);
    }
    expect((await call(jobRoute.GET, "GET", "/x", { user: b, params: { id: m.id } })).status).toBe(404);
    expect((await call(jobRoute.PATCH, "PATCH", "/x", { user: b, body: { status: "SAVED" }, params: { id: m.id } })).status).toBe(404);
    expect((await call(checkRunRoute.GET, "GET", "/x", { user: b, params: { id: run.id } })).status).toBe(404);
    expect((await call(checkRunsRoute.POST, "POST", "/x", { user: b, body: { companyId: company.id } })).status).toBe(404);
    // b's mark-seen never touches a's match.
    await call(markSeenRoute.POST, "POST", "/x", { user: b, body: { matchIds: [m.id] } });
    expect((await prisma.jobMatch.findUnique({ where: { id: m.id } })).status).toBe("NEW");
    // Unchanged for a: still watched, not paused.
    expect(await prisma.sourceWatch.findFirst({ where: { userId: a.id, sourceId: source.id } })).toMatchObject({ paused: false, hidden: false });
  });

  it("an admin may read any company", async () => {
    const admin = await makeUser({ role: "ADMIN" });
    const { company } = await makeSource();
    expect((await call(companyRoute.GET, "GET", "/x", { user: admin, params: { id: company.id } })).status).toBe(200);
  });

  it("a probe is usable only by its requester (SEC-2)", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const item = await probeItem(a, okProbe());
    const r = await call(companiesRoute.POST, "POST", "/x", { user: b, body: { probeWorkItemId: item.id } });
    expect(r).toMatchObject({ status: 400, body: { error: "probe_invalid" } });
  });
});

describe("profile", () => {
  it("GET defaults, PUT validates and enqueues a rescore only when the hash changes", async () => {
    const u = await makeUser();
    expect((await call(profileRoute.GET, "GET", "/x", { user: u })).body.profile).toMatchObject({ titles: [], remoteOk: true });
    expect((await call(profileRoute.PUT, "PUT", "/x", { user: u, body: { titles: "nope" } })).body).toMatchObject({ error: "invalid_input", field: "titles" });
    const r1 = await call(profileRoute.PUT, "PUT", "/x", { user: u, body: { titles: ["Software Engineer"] } });
    expect(r1.status).toBe(200);
    expect(r1.body.rescoreWorkItemId).toBeTruthy();
    await prisma.workItem.updateMany({ data: { status: "DONE" } });
    const r2 = await call(profileRoute.PUT, "PUT", "/x", { user: u, body: { titles: ["Software Engineer"] } });
    expect(r2.body.rescoreWorkItemId).toBeNull();
  });
});

describe("probe and add company", () => {
  it("POST /api/sources/probe → 202, rate limited at 20/hour", async () => {
    const u = await makeUser();
    const r = await call(probeRoute.POST, "POST", "/x", { user: u, body: { url: "https://boards.greenhouse.io/acme" } });
    expect(r.status).toBe(202);
    expect(await prisma.workItem.findUnique({ where: { id: r.body.workItemId } })).toMatchObject({ type: "source.probe", requestedById: u.id, priority: 1 });
    expect((await call(probeRoute.POST, "POST", "/x", { user: u, body: { url: 5 } })).body).toMatchObject({ error: "invalid_input", field: "url" });
    await prisma.workItem.createMany({ data: Array.from({ length: 20 }, () => ({ type: "source.probe", payload: {}, status: "DONE", requestedById: u.id })) });
    expect((await call(probeRoute.POST, "POST", "/x", { user: u, body: { url: "https://jobs.lever.co/x" } })).status).toBe(429);
  });

  it("adds a company, then 409 already_watching; a second user shares the source and company", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const r = await call(companiesRoute.POST, "POST", "/x", { user: a, body: { probeWorkItemId: (await probeItem(a, okProbe())).id, companyName: "Acme Typed" } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ company: { name: "Acme Typed", sharedName: "Acme" }, source: { platform: "GREENHOUSE" } });
    expect(r.body.firstCheckRunId).toBeTruthy();
    expect(r.body.matchWorkItemId).toBeTruthy();
    expect(await prisma.workItem.count({ where: { type: "source.check" } })).toBe(1);
    const again = await call(companiesRoute.POST, "POST", "/x", { user: a, body: { probeWorkItemId: (await probeItem(a, okProbe())).id } });
    expect(again).toMatchObject({ status: 409, body: { error: "already_watching", companyId: r.body.company.id } });
    const rb = await call(companiesRoute.POST, "POST", "/x", { user: b, body: { probeWorkItemId: (await probeItem(b, okProbe())).id, companyName: "Evil Name" } });
    expect(rb.status).toBe(201);
    expect(rb.body.company.id).toBe(r.body.company.id);
    expect((await prisma.company.findUnique({ where: { id: r.body.company.id } })).name).toBe("Acme");
    expect(await prisma.companySource.count()).toBe(1);
  });

  it("FE-2: not_found_or_empty is added only with addAnyway:true; other failures never", async () => {
    const u = await makeUser();
    const empty = { ok: false, errorCode: "not_found_or_empty", message: "x", candidate: { platform: "SMARTRECRUITERS", platformKey: "nope", canonicalUrl: "https://careers.smartrecruiters.com/nope", companyNameGuess: "Nope", jobCount: 0 } };
    const p1 = await probeItem(u, empty);
    expect((await call(companiesRoute.POST, "POST", "/x", { user: u, body: { probeWorkItemId: p1.id } })).body).toMatchObject({ error: "probe_failed" });
    expect((await call(companiesRoute.POST, "POST", "/x", { user: u, body: { probeWorkItemId: p1.id, addAnyway: true } })).status).toBe(201);
    const p2 = await probeItem(u, { ok: false, errorCode: "url_blocked", message: "x" });
    expect((await call(companiesRoute.POST, "POST", "/x", { user: u, body: { probeWorkItemId: p2.id, addAnyway: true } })).status).toBe(422);
    const running = await prisma.workItem.create({ data: { type: "source.probe", payload: {}, status: "RUNNING", requestedById: u.id } });
    expect((await call(companiesRoute.POST, "POST", "/x", { user: u, body: { probeWorkItemId: running.id } })).body).toMatchObject({ error: "probe_not_ready" });
  });

  it("company list, detail with sources and flag, watch patch and delete (source goes inactive)", async () => {
    const u = await makeUser();
    const { source, company } = await makeSource({ status: "BROKEN", lastErrorCode: "not_found" });
    await watch(u, source);
    await matchFor(u, source, { posting: { externalId: "open1" } });
    const list = await call(companiesRoute.GET, "GET", "/api/companies?filter=attention", { user: u });
    expect(list.body.companies).toEqual([expect.objectContaining({ id: company.id, worstStatus: "BROKEN", sourceCount: 1, openMatches: 1 })]);
    const d = await call(companyRoute.GET, "GET", "/x", { user: u, params: { id: company.id } });
    expect(d.body.sources[0]).toMatchObject({ id: source.id, status: "BROKEN", flag: { code: "not_found", actions: ["replace_url", "remove_for_me", "dismiss_today"] }, myWatch: { paused: false } });
    expect(d.body.openings.count).toBe(1);
    expect((await call(companyWatchRoute.PATCH, "PATCH", "/x", { user: u, body: { isTarget: true }, params: { id: company.id } })).body.watch.isTarget).toBe(true);
    expect((await call(companyWatchRoute.DELETE, "DELETE", "/x", { user: u, params: { id: company.id } })).status).toBe(200);
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).status).toBe("INACTIVE");
    expect(await prisma.jobPosting.findFirst({ where: { sourceId: source.id } })).toMatchObject({ closedReason: "SOURCE_INACTIVE" });
  });
});

describe("FE-11 / FE-12", () => {
  it("POST /api/companies/:id/sources adds a second page; another company's page → 409 with its id", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    const { source, company } = await makeSource();
    await watch(u, source);
    expect((await call(companySourcesRoute.POST, "POST", "/x", { user: other, body: { probeWorkItemId: (await probeItem(other, okProbe("x2"))).id }, params: { id: company.id } })).status).toBe(404);
    const r = await call(companySourcesRoute.POST, "POST", "/x", { user: u, body: { probeWorkItemId: (await probeItem(u, okProbe("acme-faculty"))).id, label: "Faculty" }, params: { id: company.id } });
    expect(r.status).toBe(201);
    expect((await prisma.companySource.findUnique({ where: { id: r.body.source.id } })).companyId).toBe(company.id);
    expect(await prisma.workItem.count({ where: { type: "match.watch", requestedById: u.id } })).toBe(1);
    const elsewhere = await makeSource({ platformKey: "taken" });
    const c = await call(companySourcesRoute.POST, "POST", "/x", { user: u, body: { probeWorkItemId: (await probeItem(u, okProbe("taken"))).id }, params: { id: company.id } });
    expect(c).toMatchObject({ status: 409, body: { error: "source_belongs_to_other_company", companyId: elsewhere.company.id } });
  });

  it("GET /api/companies/:id/postings returns match:{id,score,status}|null and filters mine=1", async () => {
    const u = await makeUser();
    const { source, company } = await makeSource();
    await watch(u, source);
    const m = await matchFor(u, source);
    await prisma.jobPosting.create({ data: { sourceId: source.id, externalId: "nomatch", title: "Accountant", url: "https://x/2", contentHash: "h" } });
    const all = await call(postingsRoute.GET, "GET", `/api/companies/${company.id}/postings`, { user: u, params: { id: company.id } });
    expect(all.body.postings).toHaveLength(2);
    expect(all.body.postings.find((p) => p.id === m.postingId).match).toEqual({ id: m.id, score: 80, status: "NEW" });
    expect(all.body.postings.find((p) => p.id !== m.postingId).match).toBeNull();
    const mine = await call(postingsRoute.GET, "GET", `/api/companies/${company.id}/postings?mine=1`, { user: u, params: { id: company.id } });
    expect(mine.body).toMatchObject({ postings: [expect.objectContaining({ id: m.postingId })], nextCursor: null });
  });
});

describe("source actions", () => {
  it("pause is per user: the source stays active while another user watches it", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const { source } = await makeSource();
    await watch(a, source);
    await watch(b, source);
    await call(sourceWatchRoute.PATCH, "PATCH", "/x", { user: a, body: { paused: true, label: "Corporate" }, params: { id: source.id } });
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).status).toBe("OK");
    await call(sourceWatchRoute.PATCH, "PATCH", "/x", { user: b, body: { paused: true }, params: { id: source.id } });
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).status).toBe("INACTIVE");
    await call(sourceWatchRoute.PATCH, "PATCH", "/x", { user: b, body: { paused: false }, params: { id: source.id } });
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).status).toBe("PENDING");
    expect((await call(sourceWatchRoute.PATCH, "PATCH", "/x", { user: a, body: { paused: "yes" }, params: { id: source.id } })).body.field).toBe("paused");
  });

  it("retry: 202 then 429 within 15 minutes; check-runs share the Check-now allowance", async () => {
    const u = await makeUser();
    const { source, company } = await makeSource();
    await watch(u, source);
    expect((await call(retryRoute.POST, "POST", "/x", { user: u, body: {}, params: { id: source.id } })).status).toBe(202);
    const again = await call(retryRoute.POST, "POST", "/x", { user: u, body: {}, params: { id: source.id } });
    expect(again.status).toBe(429);
    expect(again.body.retryAfter).toBeGreaterThan(0);
    expect((await call(checkRunsRoute.POST, "POST", "/x", { user: u, body: { companyId: company.id } })).status).toBe(429);
  });

  it("check-runs: 202 then the run is readable; 409 with no sources", async () => {
    const [u, lonely] = [await makeUser(), await makeUser()];
    const { source } = await makeSource();
    await watch(u, source);
    const r = await call(checkRunsRoute.POST, "POST", "/x", { user: u, body: {} });
    expect(r.status).toBe(202);
    const run = await call(checkRunRoute.GET, "GET", "/x", { user: u, params: { id: r.body.checkRunId } });
    expect(run.body).toMatchObject({ trigger: "MANUAL", sourcesTotal: 1, sourcesDone: 0, matching: "pending", myNewMatches: 0 });
    expect((await call(checkRunsRoute.POST, "POST", "/x", { user: lonely, body: {} })).body.error).toBe("no_sources");
    // An admin-paused source is never checked by Check now.
    const held = await makeSource({ adminPausedAt: new Date() });
    await watch(lonely, held.source);
    expect((await call(checkRunsRoute.POST, "POST", "/x", { user: lonely, body: {} })).body.error).toBe("no_sources");
    expect((await call(retryRoute.POST, "POST", "/x", { user: lonely, body: {}, params: { id: held.source.id } })).body.error).toBe("source_inactive");
  });

  it("accept-drop as a regular user hides that source's matches for the caller only", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const { source } = await makeSource({ status: "NEEDS_ATTENTION", lastErrorCode: "suspicious_drop", lastErrorDetail: "drop:40->0" });
    await watch(a, source);
    await watch(b, source);
    const ma = await matchFor(a, source);
    const mb = await prisma.jobMatch.create({ data: { userId: b.id, postingId: ma.postingId, score: 80, reasons: [], profileHash: "" } });
    const r = await call(acceptDropRoute.POST, "POST", "/x", { user: a, body: {}, params: { id: source.id } });
    expect(r.body).toMatchObject({ mode: "hidden_for_me", hidden: 1 });
    expect((await prisma.jobMatch.findUnique({ where: { id: ma.id } })).hiddenByUser).toBe(true);
    expect((await prisma.jobMatch.findUnique({ where: { id: mb.id } })).hiddenByUser).toBe(false);
    expect((await prisma.jobPosting.findUnique({ where: { id: ma.postingId } })).closedAt).toBeNull();
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).status).toBe("NEEDS_ATTENTION");
  });

  it("accept-drop as an admin starts an audited re-check run", async () => {
    const admin = await makeUser({ role: "ADMIN" });
    const { source } = await makeSource({ status: "NEEDS_ATTENTION", lastErrorCode: "suspicious_drop" });
    await watch(admin, source);
    const r = await call(acceptDropRoute.POST, "POST", "/x", { user: admin, body: {}, params: { id: source.id } });
    expect(r).toMatchObject({ status: 202, body: { mode: "recheck" } });
    expect((await prisma.workItem.findFirst({ where: { type: "source.check" } })).payload).toMatchObject({ acceptDrop: true, actorId: admin.id });
    expect(await prisma.adminAudit.count({ where: { actorId: admin.id } })).toBe(1);
  });

  it("replace links a new source to the same company and retires the old one for the caller", async () => {
    const u = await makeUser();
    const { source, company } = await makeSource();
    await watch(u, source);
    const p = await probeItem(u, { ...okProbe("acme-new"), platform: "LEVER", canonicalUrl: "https://jobs.lever.co/acme-new" });
    const r = await call(replaceRoute.POST, "POST", "/x", { user: u, body: { probeWorkItemId: p.id }, params: { id: source.id } });
    expect(r.status).toBe(200);
    const fresh = await prisma.companySource.findUnique({ where: { id: r.body.source.id } });
    expect(fresh.companyId).toBe(company.id);
    // SEC-P2-17 / V1-19: a non-admin's replace records the successor on their own watch only.
    expect(await prisma.companySource.findUnique({ where: { id: source.id } })).toMatchObject({ replacedById: null, status: "INACTIVE" });
    expect(await prisma.sourceWatch.findUnique({ where: { userId_sourceId: { userId: u.id, sourceId: source.id } } })).toMatchObject({ hidden: true, replacedBySourceId: fresh.id });
  });

  it("replace by an admin also records the shared successor (SEC-P2-17)", async () => {
    const admin = await makeUser({ role: "ADMIN" });
    const { source } = await makeSource();
    await watch(admin, source);
    const p = await probeItem(admin, { ...okProbe("acme-adm"), platform: "LEVER", canonicalUrl: "https://jobs.lever.co/acme-adm" });
    const r = await call(replaceRoute.POST, "POST", "/x", { user: admin, body: { probeWorkItemId: p.id }, params: { id: source.id } });
    expect(r.status).toBe(200);
    expect(await prisma.companySource.findUnique({ where: { id: source.id } })).toMatchObject({ replacedById: r.body.source.id });
  });
});

describe("today, jobs and tracking", () => {
  it("allSourcesOk is false with an unchecked source, true when every latest check is OK", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    let t = await call(todayRoute.GET, "GET", "/api/today", { user: u });
    expect(t.body).toMatchObject({ allSourcesOk: false, watchingCount: 1, sourceSummary: { total: 1, ok: 0, attention: 0 } });
    expect(["scheduled", "missed"]).toContain(t.body.todayRun.state);
    // An OK from an earlier day is not "checked today" (R2-3).
    const old = await prisma.checkRun.create({ data: { trigger: "MANUAL", requestedById: u.id, localDate: "2020-01-01", finishedAt: new Date() } });
    await prisma.sourceCheck.create({ data: { runId: old.id, sourceId: source.id, outcome: "OK", createdAt: new Date(Date.now() - 86400000 * 3) } });
    t = await call(todayRoute.GET, "GET", "/api/today", { user: u });
    expect(t.body).toMatchObject({ allSourcesOk: false, sourceSummary: { ok: 0, attention: 0, notCheckedToday: 1 } });
    const run = await prisma.checkRun.create({ data: { trigger: "MANUAL", requestedById: u.id, localDate: todayLocalDate(), finishedAt: new Date() } });
    await prisma.sourceCheck.create({ data: { runId: run.id, sourceId: source.id, outcome: "OK" } });
    t = await call(todayRoute.GET, "GET", "/api/today", { user: u });
    expect(t.body).toMatchObject({ allSourcesOk: true, sourceSummary: { ok: 1 } });
    // An incomplete OK is a muted flag, not "all OK".
    const inc = await prisma.sourceCheck.create({ data: { runId: run.id, sourceId: source.id, outcome: "OK", complete: false, createdAt: new Date(Date.now() + 500) } });
    t = await call(todayRoute.GET, "GET", "/api/today", { user: u });
    expect(t.body).toMatchObject({ allSourcesOk: false, sourceSummary: { attention: 1 } });
    expect(t.body.flags[0]).toMatchObject({ code: "incomplete_check", severity: "muted" });
    await prisma.sourceCheck.delete({ where: { id: inc.id } });
    await prisma.sourceCheck.create({ data: { runId: run.id, sourceId: source.id, outcome: "FAILED", createdAt: new Date(Date.now() + 1000) } });
    t = await call(todayRoute.GET, "GET", "/api/today", { user: u });
    expect(t.body).toMatchObject({ allSourcesOk: false, sourceSummary: { attention: 1 } });
  });

  it("flags show until dismissed for today (FE-1); NEW matches are grouped by company", async () => {
    const u = await makeUser();
    const { source, company } = await makeSource({ status: "BROKEN", lastErrorCode: "not_found" });
    await watch(u, source);
    await matchFor(u, source);
    let t = await call(todayRoute.GET, "GET", "/api/today", { user: u });
    expect(t.body.flags).toEqual([expect.objectContaining({ sourceId: source.id, code: "not_found", message: "Link broken: this hiring page no longer exists.", severity: "flag" })]);
    expect(t.body.newMatches).toEqual([expect.objectContaining({ company: expect.objectContaining({ id: company.id }), jobs: [expect.objectContaining({ status: "NEW" })] })]);
    expect((await call(dismissRoute.POST, "POST", "/x", { user: u, body: {}, params: { id: source.id } })).status).toBe(200);
    t = await call(todayRoute.GET, "GET", "/api/today", { user: u });
    expect(t.body.flags).toEqual([]);
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).status).toBe("BROKEN");
  });

  it("GET /api/jobs never writes; PATCH NEW→SEEN, back-dated Applied, tab counts", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    const m = await matchFor(u, source);
    await matchFor(u, source, { posting: { closedAt: new Date() } });
    let list = await call(jobsRoute.GET, "GET", "/api/jobs?tab=new", { user: u });
    expect(list.body.counts).toEqual({ new: 1, saved: 0, applied: 0, interviewing: 0, offer: 0, archive: 1 });
    await call(jobRoute.GET, "GET", "/x", { user: u, params: { id: m.id } });
    expect((await prisma.jobMatch.findUnique({ where: { id: m.id } })).status).toBe("NEW");
    expect((await call(jobRoute.PATCH, "PATCH", "/x", { user: u, body: { status: "BOGUS" }, params: { id: m.id } })).body.field).toBe("status");
    await call(jobRoute.PATCH, "PATCH", "/x", { user: u, body: { status: "SEEN" }, params: { id: m.id } });
    const at = new Date(Date.now() - 7 * 86400000).toISOString();
    const r = await call(jobRoute.PATCH, "PATCH", "/x", { user: u, body: { status: "APPLIED", at, note: "Referral", notes: "Talked to Sam" }, params: { id: m.id } });
    expect(r.body.job).toMatchObject({ status: "APPLIED", notes: "Talked to Sam" });
    expect(new Date(r.body.job.statusAt).toISOString()).toBe(at);
    const detail = await call(jobRoute.GET, "GET", "/x", { user: u, params: { id: m.id } });
    // The timeline is ordered by the (back-dated) event date, newest first.
    expect(detail.body.events.map((e) => [e.from, e.to])).toEqual([["NEW", "SEEN"], ["SEEN", "APPLIED"]]);
    list = await call(jobsRoute.GET, "GET", "/api/jobs?tab=applied", { user: u });
    expect(list.body.jobs).toHaveLength(1);
    expect(list.body.counts.applied).toBe(1);
    expect((await call(jobRoute.PATCH, "PATCH", "/x", { user: u, body: { status: "SAVED", at: "2999-01-01" }, params: { id: m.id } })).body.field).toBe("at");
    // R2-10: appliedAt is the (back-dated) Applied event; stale after staleDays.
    expect(list.body.jobs[0].appliedAt).toBe(at);
    expect(list.body.jobs[0].stale).toBe(false);
    await prisma.jobMatch.update({ where: { id: m.id }, data: { statusAt: new Date(Date.now() - 30 * 86400000) } });
    list = await call(jobsRoute.GET, "GET", "/api/jobs?tab=applied", { user: u });
    expect(list.body.jobs[0].stale).toBe(true);
  });

  it("undo: PATCH back to NEW (R2-9) writes an event; a dismissed NEW job returns to New", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    const m = await matchFor(u, source);
    await call(jobRoute.PATCH, "PATCH", "/x", { user: u, body: { status: "DISMISSED" }, params: { id: m.id } });
    const undo = await call(jobRoute.PATCH, "PATCH", "/x", { user: u, body: { status: "NEW" }, params: { id: m.id } });
    expect(undo.status).toBe(200);
    expect(undo.body.job.status).toBe("NEW");
    const detail = await call(jobRoute.GET, "GET", "/x", { user: u, params: { id: m.id } });
    expect(detail.body.events.map((e) => e.to).sort()).toEqual(["DISMISSED", "NEW"]);
  });

  it("band and strong-first sorting in New (R2-8)", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    const possible = await matchFor(u, source, { match: { score: 50 } });
    const strong = await matchFor(u, source, { match: { score: 70 } });
    await prisma.jobPosting.update({ where: { id: possible.postingId }, data: { firstSeenAt: new Date(Date.now() + 60000) } });
    const list = await call(jobsRoute.GET, "GET", "/api/jobs?tab=new", { user: u });
    expect(list.body.jobs.map((j) => [j.id, j.band])).toEqual([[strong.id, "strong"], [possible.id, "possible"]]);
    const t = await call(todayRoute.GET, "GET", "/api/today", { user: u });
    expect(t.body.newMatches.flatMap((g) => g.jobs.map((j) => j.id))).toEqual([strong.id]);
    expect(t.body.possibleCount).toBe(1);
    expect(t.body.possibleMatches[0].jobs[0].id).toBe(possible.id);
  });

  it("mark-seen moves all NEW to SEEN with events", async () => {
    const u = await makeUser();
    const { source } = await makeSource();
    await watch(u, source);
    await matchFor(u, source);
    await matchFor(u, source);
    const r = await call(markSeenRoute.POST, "POST", "/x", { user: u, body: {} });
    expect(r.body).toMatchObject({ ok: true, updated: 2 });
    expect(await prisma.jobStatusEvent.count({ where: { to: "SEEN" } })).toBe(2);
    expect((await call(markSeenRoute.POST, "POST", "/x", { user: u, body: { matchIds: "x" } })).body.field).toBe("matchIds");
  });
});
