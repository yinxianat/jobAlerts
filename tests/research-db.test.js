// Phase 2 wave 2 (Backend-Research) on the real test DB with AI_MOCK=1: F1 search, add from search,
// F2 facts (first / research / recheck / proposal), F3 relink, budgets, quotas and the routes.
// No network: probes and politeFetch are injected fakes; the AI is Platform's fixture mock.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/alerts.js", () => ({ alertError: vi.fn(async () => ({})), alertEvent: vi.fn(async () => ({})) }));
vi.mock("#lib/auth/guards.js", async (orig) => {
  const actual = await orig();
  const { default: prisma } = await import("#lib/db.js");
  const requireUser = async (request) => {
    const id = request.headers.get("x-test-user");
    const user = id ? await prisma.user.findUnique({ where: { id } }) : null;
    if (!user) return { response: Response.json({ error: "unauthenticated", message: "Sign in again." }, { status: 401 }) };
    return { user, session: { id: "s", scope: "full" } };
  };
  return {
    ...actual,
    requireUser,
    requireAdmin: async (request) => {
      const auth = await requireUser(request);
      if (auth.response) return auth;
      if (auth.user.role !== "ADMIN") return { response: Response.json({ error: "forbidden", message: "Admins only." }, { status: 403 }) };
      return auth;
    },
  };
});

const prisma = (await import("#lib/db.js")).default;
const { resetDatabase, snapshotEnv } = await import("./platform-helpers.js");
const { _resetRateLimits } = await import("#lib/rate-limit.js");
const { _resetRobotsCache } = await import("#lib/sources/robots.js");
const search = await import("#lib/companies/research/search.js");
const facts = await import("#lib/companies/research/facts.js");
const relink = await import("#lib/companies/research/relink.js");
const { addCompany, addCompanySource } = await import("#lib/companies/service.js");
const { replaceSource } = await import("#lib/sources/watch.js");
const searchRoute = await import("@/app/api/companies/search/route.js");
const companiesRoute = await import("@/app/api/companies/route.js");
const companyRoute = await import("@/app/api/companies/[id]/route.js");
const recheckRoute = await import("@/app/api/companies/[id]/facts/recheck/route.js");
const relinkRoute = await import("@/app/api/sources/[id]/relink/route.js");
const adminFactsRoute = await import("@/app/api/admin/companies/[id]/facts/route.js");

const ORIGIN = "http://localhost:3000";
const call = async (handler, method, { user, body, params = {} } = {}) => {
  const headers = { "content-type": "application/json", origin: ORIGIN };
  if (user) headers["x-test-user"] = user.id;
  const res = await handler(new Request(`${ORIGIN}/x`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { params: Promise.resolve(params) });
  return { status: res.status, body: await res.json() };
};

let restore;
let n = 0;
beforeEach(async () => {
  restore = snapshotEnv();
  process.env.AI_MOCK = "1";
  process.env.BASE_URL = ORIGIN;
  delete process.env.RAILWAY_ENVIRONMENT;
  for (const k of ["AI_DAILY_BUDGET_CENTS", "AI_ADMIN_DAILY_BUDGET_CENTS", "AI_GLOBAL_DAILY_BUDGET_CENTS"]) delete process.env[k];
  await resetDatabase();
  _resetRateLimits();
  _resetRobotsCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  restore();
  vi.restoreAllMocks();
});

const makeUser = (data = {}) => {
  n += 1;
  return prisma.user.create({ data: { email: `r${n}${Date.now()}@example.test`, canonicalEmail: `r${n}${Date.now()}@example.test`, username: `r${n}${Date.now()}`, ...data } });
};
const ctx = () => ({ signal: new AbortController().signal, deadlineAt: Date.now() + 210_000, progress: vi.fn(async () => {}) });
const item = (type, payload, user, extra = {}) => prisma.workItem.create({ data: { type, payload, requestedById: user?.id ?? null, status: "RUNNING", ...extra } });

// ── fakes ────────────────────────────────────────────────────────────────────
const BOARDS = { mockacme: "Mock Acme", mockcollision: "Mock Collision", mockunsourced: "Mock Unsourced" };
function fakeProbe() {
  const fn = async (url) => {
    fn.calls.push(url);
    const gh = /greenhouse\.io\/([a-z0-9]+)/.exec(url);
    if (gh && BOARDS[gh[1]]) return { ok: true, platform: "GREENHOUSE", platformKey: gh[1], canonicalUrl: `https://job-boards.greenhouse.io/${gh[1]}`, companyNameGuess: BOARDS[gh[1]], jobCount: 4, sampleTitles: ["Engineer", "Designer"], complete: true };
    if (gh) return { ok: false, errorCode: "not_found", message: "We couldn't find that job board.", actions: ["fix_link"] };
    const us = /usajobs\.gov\/search\/results\/\?a=([A-Z0-9]+)/.exec(url);
    if (us) return { ok: true, platform: "USAJOBS", platformKey: us[1], canonicalUrl: url, companyNameGuess: "Veterans Affairs Test Agency", jobCount: 7, sampleTitles: ["IT Specialist"], complete: true };
    return { ok: false, errorCode: "not_a_job_board", message: "That page doesn't list jobs.", actions: [] };
  };
  fn.calls = [];
  return fn;
}
const json = (url, body, status = 200) => ({ status, url, headers: { "content-type": "application/json" }, text: JSON.stringify(body) });
function fakeFetcher({ pages = {}, propublica = {} } = {}) {
  const fn = async (url) => {
    fn.calls.push(url);
    if (url.endsWith("/robots.txt")) return { status: 404, url, headers: {}, text: "" };
    if (url.includes("codelist/agencysubelements")) return json(url, { CodeList: [{ ValidValue: [{ Code: "VATA", Value: "Veterans Affairs Test Agency", IsDisabled: "No" }] }] });
    const org = /organizations\/(\d{9})\.json/.exec(url);
    if (org) return propublica[org[1]] ? json(url, { organization: propublica[org[1]] }) : json(url, {}, 404);
    if (url.includes("search.json")) return json(url, { organizations: [] });
    const slug = /mock-careers\.test\/([a-z]+)\//.exec(url)?.[1];
    if (pages[url]) return { status: 200, url, headers: { "content-type": "text/html" }, text: pages[url] };
    if (slug) return { status: 200, url, headers: { "content-type": "text/html" }, text: `<a href="https://boards.greenhouse.io/mock${slug}">Our jobs</a>` };
    return { status: 404, url, headers: {}, text: "" };
  };
  fn.calls = [];
  return fn;
}

async function runSearch(user, name, deps = {}) {
  const it = await item("company.search", { name, city: null, state: null }, user);
  return { item: it, result: await search.runCompanySearch(it, ctx(), { probe: deps.probe ?? fakeProbe(), fetcher: deps.fetcher ?? fakeFetcher() }) };
}

// ── F1 ───────────────────────────────────────────────────────────────────────
describe("F1 company search", () => {
  it("MockAcme: a verified page, stored as the caller's DONE source.probe item unmodified; domain verified by our fetch", async () => {
    const u = await makeUser();
    const probe = fakeProbe();
    const { result } = await runSearch(u, "MockAcme", { probe });
    expect(result.foundNothing).toBe(false);
    const c = result.candidates[0];
    expect(c).toMatchObject({ name: "Mock Acme", provenance: "AI_JUDGMENT", domain: "mock-careers.test", watching: false, existingCompanyId: null, sourceUrls: ["https://mock-careers.test/acme/about"] });
    expect(c.website).toBe("https://mock-careers.test/acme/");
    const page = c.hiringPages[0];
    expect(page).toMatchObject({ url: "https://boards.greenhouse.io/mockacme", verified: true, provenance: "MEASURED", platform: "GREENHOUSE", jobCount: 4, nameMismatch: null });
    const stored = await prisma.workItem.findUnique({ where: { id: page.probeWorkItemId } });
    expect(stored).toMatchObject({ type: "source.probe", status: "DONE", requestedById: u.id });
    expect(stored.resultJson).toEqual(await fakeProbe()("https://boards.greenhouse.io/mockacme"));
    expect(JSON.stringify(result)).not.toContain("privately held software"); // no page text stored (SEC-P2-22)
    // AI spend charged to the caller, gather + extract
    const calls = await prisma.aiCall.findMany();
    expect(calls.map((x) => x.feature).sort()).toEqual(["company.search.extract", "company.search.gather"]);
    expect(calls.every((x) => x.userId === u.id)).toBe(true);
  });

  it("MockNoprobe: in sources but the probe fails → greyed, found nothing", async () => {
    const { result } = await runSearch(await makeUser(), "MockNoprobe");
    expect(result.candidates[0].hiringPages[0]).toMatchObject({ verified: false, reason: "probe_failed", probeError: "not_found", probeWorkItemId: null, url: "https://boards.greenhouse.io/mocknoprobe" });
    expect(result.foundNothing).toBe(true);
  });

  it("MockUnsourced / MockHallucinate / MockBreakout: never probed, no link rendered", async () => {
    for (const word of ["MockUnsourced", "MockHallucinate", "MockBreakout"]) {
      const probe = fakeProbe();
      const { result } = await runSearch(await makeUser(), word, { probe });
      expect(probe.calls).toEqual([]);
      expect(result.candidates[0].hiringPages[0]).toMatchObject({ verified: false, reason: "not_in_sources", url: null });
    }
  });

  it("MockFederal: the codelist-valid agency gets a probed USAJOBS page shown by its codelist name; MockAgency's code is rejected", async () => {
    const fed = await runSearch(await makeUser(), "MockFederal");
    expect(fed.result.candidates[0].agency).toEqual({ code: "VATA", name: "Veterans Affairs Test Agency" });
    expect(fed.result.candidates[0].hiringPages[0]).toMatchObject({ verified: true, platform: "USAJOBS", url: "https://www.usajobs.gov/search/results/?a=VATA" });
    const bad = await runSearch(await makeUser(), "MockAgency");
    expect(bad.result.candidates[0]).toMatchObject({ agency: null, agencyRejected: "unknown", hiringPages: [] });
  });

  it("MockSearcherror: nothing found", async () => {
    const { result } = await runSearch(await makeUser(), "MockSearcherror");
    expect(result).toMatchObject({ candidates: [], foundNothing: true, incomplete: true });
  });

  it("existingCompanyId and watching per candidate", async () => {
    const u = await makeUser();
    const company = await prisma.company.create({ data: { name: "Mock Acme", normalizedName: "mock acme" } });
    await prisma.companySource.create({ data: { companyId: company.id, platform: "GREENHOUSE", platformKey: "mockacme", url: "https://job-boards.greenhouse.io/mockacme" } });
    await prisma.watchedCompany.create({ data: { userId: u.id, companyId: company.id } });
    const { result } = await runSearch(u, "MockAcme");
    expect(result.candidates[0]).toMatchObject({ existingCompanyId: company.id, watching: true });
    const other = await runSearch(await makeUser(), "MockAcme");
    expect(other.result.candidates[0]).toMatchObject({ existingCompanyId: company.id, watching: false });
  });

  it("probes count toward the caller's quota (20/hour): with 19 used, only 1 more runs", async () => {
    const u = await makeUser();
    await prisma.workItem.createMany({ data: Array.from({ length: 19 }, () => ({ type: "source.probe", payload: {}, status: "DONE", requestedById: u.id })) });
    const probe = fakeProbe();
    const { result } = await runSearch(u, "MockFederal", { probe }); // 1 page
    expect(probe.calls).toHaveLength(1);
    expect(result.candidates[0].hiringPages[0].verified).toBe(true);
    const again = await runSearch(u, "MockAcme", { probe: fakeProbe() });
    expect(again.result.candidates[0].hiringPages[0]).toMatchObject({ verified: false, reason: "probe_quota" });
    expect(await prisma.workItem.count({ where: { type: "source.probe", requestedById: u.id } })).toBe(20);
  });

  it("budget gate at run: a $0 user fails research_unavailable and spends nothing", async () => {
    const u = await makeUser({ aiDailyBudgetCents: 0 });
    await expect(runSearch(u, "MockAcme")).rejects.toMatchObject({ code: "research_unavailable" });
    expect(await prisma.aiCall.count({ where: { outcome: { not: "budget_blocked" } } })).toBe(0);
  });

  it("route: 202, validation, $0 → 403, 10/hour → 429", async () => {
    const u = await makeUser();
    const ok = await call(searchRoute.POST, "POST", { user: u, body: { name: "MockAcme", state: "tx" } });
    expect(ok.status).toBe(202);
    expect((await prisma.workItem.findUnique({ where: { id: ok.body.workItemId } })).payload).toEqual({ name: "MockAcme", city: null, state: "TX" });
    expect((await call(searchRoute.POST, "POST", { user: u, body: { name: "MockAcme", state: "TX" } })).body.workItemId).toBe(ok.body.workItemId); // dedupe
    expect((await call(searchRoute.POST, "POST", { user: u, body: { name: "x" } })).body).toMatchObject({ error: "invalid_input", field: "name" });
    expect((await call(searchRoute.POST, "POST", { user: u, body: { name: "Acme", state: "ZZ" } })).body).toMatchObject({ field: "state" });
    const broke = await makeUser({ aiDailyBudgetCents: 0 });
    expect(await call(searchRoute.POST, "POST", { user: broke, body: { name: "Acme" } })).toMatchObject({ status: 403, body: { error: "research_unavailable" } });
    await prisma.workItem.createMany({ data: Array.from({ length: 9 }, () => ({ type: "company.search", payload: {}, status: "DONE", requestedById: u.id })) });
    expect(await call(searchRoute.POST, "POST", { user: u, body: { name: "Globex" } })).toMatchObject({ status: 429, body: { error: "rate_limited" } });
    expect((await call(searchRoute.POST, "POST", { body: { name: "Acme" } })).status).toBe(401);
  });
});

// ── Add from search ─────────────────────────────────────────────────────────
const probeItem = (user, result) => prisma.workItem.create({ data: { type: "source.probe", payload: { url: "x" }, status: "DONE", requestedById: user.id, resultJson: result } });
const okProbe = (key, platform = "GREENHOUSE", name = "Mock Acme") => ({ ok: true, platform, platformKey: key, canonicalUrl: platform === "USAJOBS" ? `https://www.usajobs.gov/search/results/?a=${key}` : `https://job-boards.greenhouse.io/${key}`, companyNameGuess: name, jobCount: 2, sampleTitles: [] });

describe("POST /api/companies {probeWorkItemIds} (V1-17)", () => {
  it("adds one company with several pages in one transaction, records foundingPlatform and enqueues first facts charged to the adder", async () => {
    const u = await makeUser();
    const a = await probeItem(u, okProbe("mockacme"));
    const b = await probeItem(u, okProbe("mockacme2"));
    const r = await call(companiesRoute.POST, "POST", { user: u, body: { probeWorkItemIds: [a.id, b.id], companyName: "Acme (mine)" } });
    expect(r.status).toBe(201);
    expect(r.body.sources).toHaveLength(2);
    expect(r.body.company.name).toBe("Acme (mine)");
    const company = await prisma.company.findUnique({ where: { id: r.body.company.id }, include: { sources: true } });
    expect(company).toMatchObject({ name: "Mock Acme", foundingPlatform: "GREENHOUSE", website: null, domain: null, sector: "UNKNOWN" });
    expect(company.sources).toHaveLength(2);
    const f = await prisma.workItem.findUnique({ where: { id: r.body.factsWorkItemId } });
    expect(f).toMatchObject({ type: "company.facts", requestedById: u.id, dedupeKey: `company.facts:${company.id}` });
    expect(f.payload).toEqual({ companyId: company.id, mode: "first", payerId: u.id });
  });

  it("rejects another user's probe, bad lists, and a page that belongs to another company (nothing written)", async () => {
    const u = await makeUser();
    const v = await makeUser();
    const theirs = await probeItem(v, okProbe("x1"));
    expect((await call(companiesRoute.POST, "POST", { user: u, body: { probeWorkItemIds: [theirs.id] } })).body.error).toBe("probe_invalid");
    expect((await call(companiesRoute.POST, "POST", { user: u, body: { probeWorkItemIds: [] } })).body).toMatchObject({ error: "invalid_input", field: "probeWorkItemIds" });
    const other = await prisma.company.create({ data: { name: "Other", normalizedName: "other" } });
    await prisma.companySource.create({ data: { companyId: other.id, platform: "GREENHOUSE", platformKey: "taken", url: "https://job-boards.greenhouse.io/taken" } });
    const a = await probeItem(u, okProbe("fresh1"));
    const b = await probeItem(u, okProbe("taken"));
    const r = await call(companiesRoute.POST, "POST", { user: u, body: { probeWorkItemIds: [a.id, b.id] } });
    expect(r).toMatchObject({ status: 409, body: { error: "source_belongs_to_other_company" } });
    expect(await prisma.companySource.count({ where: { platformKey: "fresh1" } })).toBe(0);
  });
});

// ── F2 ───────────────────────────────────────────────────────────────────────
async function companyWith({ name, foundingPlatform = "GREENHOUSE", key = "mockacme", watcher = null, ...rest }) {
  const company = await prisma.company.create({ data: { name, normalizedName: name.toLowerCase(), foundingPlatform, ...rest } });
  const source = await prisma.companySource.create({ data: { companyId: company.id, platform: foundingPlatform, platformKey: key, url: foundingPlatform === "USAJOBS" ? `https://www.usajobs.gov/search/results/?a=${key}` : `https://job-boards.greenhouse.io/${key}`, status: "OK" } });
  if (watcher) {
    await prisma.watchedCompany.create({ data: { userId: watcher.id, companyId: company.id } });
    await prisma.sourceWatch.create({ data: { userId: watcher.id, sourceId: source.id } });
  }
  return { company, source };
}
const runFacts = async (company, mode, payer, fetcher = fakeFetcher()) => facts.runCompanyFacts(await item("company.facts", { companyId: company.id, mode, payerId: payer?.id ?? null }, payer), ctx(), { fetcher });

describe("F2 facts", () => {
  it("first facts for MockAcme: verified domain via our fetch, sector/hq applied (Cited), charged to the adder only", async () => {
    const u = await makeUser();
    const { company } = await companyWith({ name: "MockAcme", watcher: u });
    const r = await runFacts(company, "first", u);
    expect(r).toMatchObject({ status: "DONE", signalsOnly: false });
    expect(r.applied.sort()).toEqual(["hqCity", "hqState", "sector"]);
    const c = await prisma.company.findUnique({ where: { id: company.id } });
    expect(c).toMatchObject({ sector: "PRIVATE", hqCity: "Austin", hqState: "TX", domain: "mock-careers.test", factsStatus: "DONE" });
    expect(c.factsJson.fields.sector).toMatchObject({ provenance: "CITED", sourceUrl: "https://mock-careers.test/acme/about" });
    expect(c.factsJson.fields.sector.quote.length).toBeLessThanOrEqual(300);
    expect(JSON.stringify(c.factsJson)).not.toContain("logistics teams"); // no page text beyond the quote
    const ai = await prisma.aiCall.findMany();
    expect(ai.length).toBe(2);
    expect(ai.every((x) => x.userId === u.id)).toBe(true); // never background spend
    expect(await prisma.adminAudit.count()).toBe(0); // first facts are not a recheck
  });

  it("$0 adder: signals only, factsStatus NONE, no AI call at all; a watcher with budget sees Research facts", async () => {
    const broke = await makeUser({ aiDailyBudgetCents: 0 });
    const rich = await makeUser();
    const { company } = await companyWith({ name: "MockAcme", watcher: broke });
    await prisma.watchedCompany.create({ data: { userId: rich.id, companyId: company.id } });
    const queued = await facts.enqueueFirstFacts({ companyId: company.id, userId: broke.id });
    expect(queued.mode).toBe("signals");
    const it2 = await prisma.workItem.findUnique({ where: { id: queued.id } });
    const r = await facts.runCompanyFacts({ ...it2 }, ctx(), { fetcher: fakeFetcher() });
    expect(r).toMatchObject({ status: "NONE", signalsOnly: true, mode: "signals" });
    expect((await facts.getCompanyFacts(rich, company.id)).inProgress).toBe(true);
    await prisma.workItem.update({ where: { id: queued.id }, data: { status: "DONE" } });
    expect(await prisma.aiCall.count()).toBe(0);
    expect((await prisma.company.findUnique({ where: { id: company.id } })).factsStatus).toBe("NONE");
    expect(await facts.enqueueFirstFacts({ companyId: company.id, userId: rich.id })).toBeNull(); // first facts run once
    expect((await facts.getCompanyFacts(rich, company.id)).actions).toMatchObject({ research: true, recheck: false, budgetOk: true });
    expect((await facts.getCompanyFacts(broke, company.id)).actions).toMatchObject({ research: false, budgetOk: false });
    const req = await facts.requestFactsResearch(rich, company.id);
    expect(req.mode).toBe("research");
    expect((await prisma.company.findUnique({ where: { id: company.id } })).factsRecheckAt).toBeNull(); // doesn't use the 24 h limit
  });

  it("a payer who runs out between enqueue and run: first facts degrade to signals, a recheck fails research_unavailable", async () => {
    const u = await makeUser({ aiDailyBudgetCents: 0 });
    const { company } = await companyWith({ name: "MockAcme", watcher: u });
    expect((await runFacts(company, "first", u)).signalsOnly).toBe(true);
    await expect(runFacts(company, "recheck", u)).rejects.toMatchObject({ code: "research_unavailable" });
  });

  it("SEC-P2-3: adding a USAJOBS page to an existing private company changes nothing", async () => {
    const u = await makeUser();
    const { company } = await companyWith({ name: "Stripe Test", watcher: u, key: "stripetest" });
    const p = await probeItem(u, okProbe("VATA", "USAJOBS", "Veterans Affairs Test Agency"));
    await addCompanySource(u, company.id, { probeWorkItemId: p.id });
    expect(await prisma.companySource.count({ where: { companyId: company.id, platform: "USAJOBS" } })).toBe(1);
    await runFacts(company, "signals", u);
    const c = await prisma.company.findUnique({ where: { id: company.id } });
    expect(c).toMatchObject({ foundingPlatform: "GREENHOUSE", sector: "UNKNOWN", pension: "UNKNOWN" });
    expect(c.factsJson.fields).toEqual({});
  });

  it("a company founded from USAJOBS gets federal + FERS (Measured), and research never overwrites it", async () => {
    const u = await makeUser();
    const { company } = await companyWith({ name: "MockCalpers Federal", foundingPlatform: "USAJOBS", key: "VATA", watcher: u });
    await runFacts(company, "first", u);
    const c = await prisma.company.findUnique({ where: { id: company.id } });
    expect(c).toMatchObject({ sector: "GOVERNMENT_FEDERAL", pension: "DEFINED_BENEFIT" });
    expect(c.factsJson.fields.sector.provenance).toBe("MEASURED");
    expect(c.factsJson.fields.retirementSystem).toMatchObject({ value: "FERS", provenance: "MEASURED" });
    expect(c.factsProposalJson).toBeNull(); // the CalPERS state/local claim doesn't even become a proposal
  });

  it("ProPublica EIN from the sources + subsection_code 3 → NONPROFIT (Cited), EIN stored as 9 digits", async () => {
    const u = await makeUser();
    const { company } = await companyWith({ name: "MockNonprofit Foundation", watcher: u });
    await runFacts(company, "first", u, fakeFetcher({ propublica: { "990000001": { ein: 990000001, name: "Mock Nonprofit Foundation", subsection_code: 3 } } }));
    const c = await prisma.company.findUnique({ where: { id: company.id } });
    expect(c).toMatchObject({ sector: "NONPROFIT", ein: "990000001" });
    expect(c.factsJson.fields.sector).toMatchObject({ provenance: "CITED", sourceUrl: "https://projects.propublica.org/nonprofits/organizations/990000001" });
  });

  it("domain is not unique: MockAcme and MockCollision both get mock-careers.test", async () => {
    const u = await makeUser();
    const a = await companyWith({ name: "MockAcme", watcher: u, key: "mockacme" });
    const b = await companyWith({ name: "MockCollision", watcher: u, key: "mockcollision" });
    await runFacts(a.company, "first", u);
    await runFacts(b.company, "first", u);
    const rows = await prisma.company.findMany({ where: { domain: "mock-careers.test" } });
    expect(rows).toHaveLength(2);
    expect((await prisma.company.findUnique({ where: { id: b.company.id } })).website).toBe("https://mock-careers.test/");
  });

  it("recheck: watch required (admin exempt), 24 h DB limit, proposal for a changed value, admin applies it, audit and prev facts kept", async () => {
    const u = await makeUser();
    const stranger = await makeUser();
    const admin = await makeUser({ role: "ADMIN" });
    const { company } = await companyWith({ name: "MockCalpers District", watcher: u, key: "mockcalpers" });
    await runFacts(company, "first", u);
    let c = await prisma.company.findUnique({ where: { id: company.id } });
    expect(c).toMatchObject({ pension: "DEFINED_BENEFIT", sector: "GOVERNMENT_STATE_LOCAL" });
    // Someone (an earlier admin edit) had set a different cited value; the recheck must not overwrite it.
    await prisma.company.update({ where: { id: company.id }, data: { pension: "HYBRID", factsJson: { ...c.factsJson, fields: { ...c.factsJson.fields, pension: { value: "HYBRID", provenance: "CITED" } } } } });

    expect(await call(recheckRoute.POST, "POST", { user: stranger, params: { id: company.id } })).toMatchObject({ status: 404 });
    const res = await call(recheckRoute.POST, "POST", { user: u, params: { id: company.id } });
    expect(res).toMatchObject({ status: 202, body: { mode: "recheck" } });
    expect(await call(recheckRoute.POST, "POST", { user: admin, params: { id: company.id } })).toMatchObject({ status: 409, body: { error: "check_in_progress" } });
    const queued = await prisma.workItem.findUnique({ where: { id: res.body.workItemId } });
    await facts.runCompanyFacts(queued, ctx(), { fetcher: fakeFetcher() });
    await prisma.workItem.update({ where: { id: queued.id }, data: { status: "DONE" } });

    c = await prisma.company.findUnique({ where: { id: company.id } });
    expect(c.pension).toBe("HYBRID");
    expect(c.factsProposalJson.fields).toMatchObject([{ field: "pension", from: "HYBRID", to: "DEFINED_BENEFIT", sourceUrl: "https://www.calpers.ca.gov/page/employers/mock-calpers-district" }]);
    expect(c.factsPrevJson.fields.pension.value).toBe("HYBRID");
    const audit = await prisma.adminAudit.findFirst({ where: { action: "company.facts_recheck" } });
    expect(audit).toMatchObject({ actorId: u.id, targetId: company.id });
    expect(audit.detailJson).toMatchObject({ mode: "recheck", before: { pension: "HYBRID" }, proposed: [{ field: "pension" }] });
    expect(audit.detailJson.sourceUrls).toContain("https://www.calpers.ca.gov/page/employers/mock-calpers-district");

    const again = await call(recheckRoute.POST, "POST", { user: u, params: { id: company.id } });
    expect(again).toMatchObject({ status: 429, body: { error: "facts_recheck_too_soon" } });
    expect(again.body.retryAfter).toBeGreaterThan(80_000);

    const detail = await call(companyRoute.GET, "GET", { user: u, params: { id: company.id } });
    expect(detail.body.facts).toMatchObject({ status: "DONE", proposal: { pendingAdmin: true }, actions: { recheck: false } });
    expect(detail.body.facts.rows.find((r) => r.field === "retirementSystem")).toMatchObject({ value: "CalPERS", provenance: "CITED" });
    expect(detail.body.company).toBeTruthy(); // the rest of the detail is unchanged

    expect((await call(adminFactsRoute.POST, "POST", { user: u, params: { id: company.id }, body: { action: "apply" } })).status).toBe(403);
    const applied = await call(adminFactsRoute.POST, "POST", { user: admin, params: { id: company.id }, body: { action: "apply" } });
    expect(applied).toMatchObject({ status: 200, body: { applied: ["pension"], company: { pension: "DEFINED_BENEFIT" } } });
    c = await prisma.company.findUnique({ where: { id: company.id } });
    expect(c.factsProposalJson).toBeNull();
    expect(await prisma.adminAudit.count({ where: { action: "company.facts_proposal_apply", actorId: admin.id } })).toBe(1);
    expect((await call(adminFactsRoute.POST, "POST", { user: admin, params: { id: company.id }, body: { action: "dismiss" } })).status).toBe(409);

    // Admins may recheck a company they don't watch (once the 24 h limit passes).
    await prisma.company.update({ where: { id: company.id }, data: { factsRecheckAt: new Date(Date.now() - 25 * 3_600_000) } });
    expect((await call(recheckRoute.POST, "POST", { user: admin, params: { id: company.id } })).status).toBe(202);
  });

  it("a failed recheck keeps the old facts", async () => {
    const u = await makeUser();
    const { company } = await companyWith({ name: "MockAcme", watcher: u });
    await runFacts(company, "first", u);
    const before = await prisma.company.findUnique({ where: { id: company.id } });
    await prisma.company.update({ where: { id: company.id }, data: { name: "__infra__ MockAcme" } });
    await expect(runFacts(company, "recheck", u)).rejects.toMatchObject({ code: "ai_unavailable" });
    const after = await prisma.company.findUnique({ where: { id: company.id } });
    expect(after.factsJson).toEqual(before.factsJson);
    expect(after.factsStatus).toBe("DONE");
  });

  it("addCompany (the single add) enqueues first facts once, after the transaction", async () => {
    const u = await makeUser();
    const p = await probeItem(u, okProbe("solo1"));
    const r = await addCompany(u, { probeWorkItemId: p.id });
    expect(await prisma.workItem.count({ where: { type: "company.facts", dedupeKey: `company.facts:${r.company.id}` } })).toBe(1);
  });
});

// ── F3 ───────────────────────────────────────────────────────────────────────
describe("F3 relink", () => {
  it("offered only on broken-type pages; candidates probed and confirmed through /replace", async () => {
    const u = await makeUser();
    const { company, source } = await companyWith({ name: "MockAcme", watcher: u, key: "oldacme" });
    expect(await call(relinkRoute.POST, "POST", { user: u, params: { id: source.id } })).toMatchObject({ status: 409, body: { error: "relink_not_offered" } });
    await prisma.companySource.update({ where: { id: source.id }, data: { status: "BROKEN" } });
    expect(await call(relinkRoute.POST, "POST", { user: await makeUser(), params: { id: source.id } })).toMatchObject({ status: 404 });
    const res = await call(relinkRoute.POST, "POST", { user: u, params: { id: source.id } });
    expect(res.status).toBe(202);
    const queued = await prisma.workItem.findUnique({ where: { id: res.body.workItemId } });
    expect(queued).toMatchObject({ type: "source.relink", requestedById: u.id });
    const result = await relink.runRelink(queued, ctx(), { probe: fakeProbe(), fetcher: fakeFetcher() });
    expect(result).toMatchObject({ sourceId: source.id, companyId: company.id, foundNothing: false });
    const cand = result.candidates[0];
    expect(cand).toMatchObject({ url: "https://boards.greenhouse.io/mockacme", verified: true, provenance: "MEASURED", whyNot: null });
    const replaced = await replaceSource(u, source.id, cand.probeWorkItemId);
    expect(replaced.source).toMatchObject({ platformKey: "mockacme", companyId: company.id });
  });

  it("the broken page itself is never offered; a $0 user can't start one", async () => {
    const u = await makeUser();
    const { source } = await companyWith({ name: "MockAcme", watcher: u, key: "mockacme" });
    await prisma.companySource.update({ where: { id: source.id }, data: { status: "OUTDATED", url: "https://boards.greenhouse.io/mockacme" } });
    const it2 = await item("source.relink", { sourceId: source.id }, u);
    const r = await relink.runRelink(it2, ctx(), { probe: fakeProbe(), fetcher: fakeFetcher() });
    expect(r.candidates).toEqual([]);
    expect(r.foundNothing).toBe(true);
    const broke = await makeUser({ aiDailyBudgetCents: 0 });
    await prisma.sourceWatch.create({ data: { userId: broke.id, sourceId: source.id } });
    expect(await call(relinkRoute.POST, "POST", { user: broke, params: { id: source.id } })).toMatchObject({ status: 403, body: { error: "research_unavailable" } });
  });
});
