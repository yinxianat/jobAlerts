// Story Bank v1 routes and service (TEAM-BRIEF SB-4, SB-5, SB-7): CRUD, owner scoping (another
// user's id → 404 on every route), validation and caps, quick capture with title derivation,
// search and filters, counts, export, the 300 cap, cascade on account delete, the write rate
// limit, and no story text in logs. Real test DB; only the session guard is stubbed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { logger } from "#lib/logger.js";
import { deleteUserAccount } from "#lib/admin/users.js";
import { STORY_LIMITS } from "#lib/stories/validate.js";
import { STORY_PAGE_SIZE } from "#lib/stories/service.js";
import { makeUser, prisma, resetDb } from "./support/db.js";
import * as listRoute from "@/app/api/stories/route.js";
import * as oneRoute from "@/app/api/stories/[id]/route.js";
import * as exportRoute from "@/app/api/stories/export/route.js";

const ORIGIN = "http://localhost:3000";
function req(method, path, { user, body, origin = ORIGIN } = {}) {
  const headers = { "content-type": "application/json", origin };
  if (user) headers["x-test-user"] = user.id;
  return new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
}
async function call(handler, method, path = "/api/stories", opts = {}) {
  const res = await handler(req(method, path, opts), { params: Promise.resolve(opts.params ?? {}) });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body, headers: res.headers };
}
const create = (user, body) => call(listRoute.POST, "POST", "/api/stories", { user, body });
const patch = (user, id, body) => call(oneRoute.PATCH, "PATCH", `/api/stories/${id}`, { user, body, params: { id } });
const list = (user, qs = "") => call(listRoute.GET, "GET", `/api/stories${qs}`, { user });

beforeEach(async () => {
  await resetDb();
  _resetRateLimits();
});
afterEach(() => vi.restoreAllMocks());

describe("auth and CSRF", () => {
  const cases = [
    [listRoute.GET, "GET"], [listRoute.POST, "POST"], [oneRoute.GET, "GET"], [oneRoute.PATCH, "PATCH"], [oneRoute.DELETE, "DELETE"], [exportRoute.GET, "GET"],
  ];
  it.each(cases.map((c, i) => [i, ...c]))("route %i is 401 without a session", async (_i, handler, method) => {
    const r = await call(handler, method, "/api/stories/x", { body: method === "GET" ? undefined : {}, params: { id: "x" } });
    expect(r.status).toBe(401);
    expect(r.body.error).toBe("unauthenticated");
  });

  it("a cross-site write is refused before anything runs", async () => {
    const u = await makeUser();
    const r = await call(listRoute.POST, "POST", "/api/stories", { user: u, body: { originalText: "hi" }, origin: "https://evil.example" });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe("cross_site_blocked");
    expect(await prisma.story.count()).toBe(0);
  });
});

describe("quick capture and CRUD", () => {
  it("creates with only the text: derived title, DRAFT, BEHAVIORAL", async () => {
    const u = await makeUser();
    const r = await create(u, { originalText: "  Stayed late to fix the billing outage. Customers were double charged.\nMore later." });
    expect(r.status).toBe(201);
    expect(r.body.story).toMatchObject({ title: "Stayed late to fix the billing outage", status: "DRAFT", questionKinds: ["BEHAVIORAL"], tags: [], pinned: false, promptKey: null });
    expect(r.body.story.originalText).toBe("Stayed late to fix the billing outage. Customers were double charged.\nMore later.");
    expect(r.body.story.userId).toBeUndefined();
    expect(r.headers.get("cache-control")).toContain("no-store");
  });

  it("a prompt sets its tag and kind when none are sent", async () => {
    const u = await makeUser();
    const r = await create(u, { originalText: "The cache bug", promptKey: "hardest_bug" });
    expect(r.body.story).toMatchObject({ promptKey: "hardest_bug", tags: ["debugging"], questionKinds: ["TECHNICAL"] });
  });

  it("an explicit title is kept; kinds follow the tags' groups when not sent", async () => {
    const u = await makeUser();
    const r = await create(u, { originalText: "x", title: "My title", tags: ["conflict", "migration"] });
    expect(r.body.story).toMatchObject({ title: "My title", tags: ["conflict", "migration"], questionKinds: ["BEHAVIORAL", "TECHNICAL"] });
  });

  it("reads, edits every field, and deletes", async () => {
    const u = await makeUser();
    const { body } = await create(u, { originalText: "Rough note" });
    const id = body.story.id;
    expect((await call(oneRoute.GET, "GET", `/api/stories/${id}`, { user: u, params: { id } })).body.story.originalText).toBe("Rough note");
    const all = {
      title: "Led the migration", situation: "Old DB", task: "Move it", action: "I planned it", result: "Zero downtime", impact: "Saved $40k a year",
      happenedOn: "2024-03", workplace: "Acme", roleAtTime: "Senior engineer", tags: ["migration", "ownership"], questionKinds: ["TECHNICAL"],
      skills: ["Postgres", " Kafka ", "postgres", ""], status: "READY", pinned: true, promptKey: "big_migration",
    };
    const p = await patch(u, id, all);
    expect(p.status).toBe(200);
    expect(p.body.story).toMatchObject({ ...all, skills: ["Postgres", "Kafka"] });
    // Clearing optional fields; a cleared title is derived again from the text.
    const c = await patch(u, id, { title: "", situation: null, happenedOn: "", tags: [], skills: [] });
    expect(c.body.story).toMatchObject({ title: "Rough note", situation: null, happenedOn: null, tags: [], skills: [] });
    const d = await call(oneRoute.DELETE, "DELETE", `/api/stories/${id}`, { user: u, params: { id } });
    expect(d).toMatchObject({ status: 200, body: { ok: true } });
    expect((await call(oneRoute.GET, "GET", `/api/stories/${id}`, { user: u, params: { id } })).status).toBe(404);
  });

  it("a 404 has the story copy", async () => {
    const u = await makeUser();
    const r = await call(oneRoute.GET, "GET", "/api/stories/nope", { user: u, params: { id: "nope" } });
    expect(r).toMatchObject({ status: 404, body: { error: "not_found", message: "This story doesn't exist or was deleted." } });
  });
});

describe("owner scoping: another user's story is 404 on every route", () => {
  it("GET, PATCH, DELETE, list and export never see it", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const { body } = await create(a, { originalText: "A's secret story", tags: ["conflict"] });
    const id = body.story.id;
    expect((await call(oneRoute.GET, "GET", "/x", { user: b, params: { id } })).status).toBe(404);
    expect((await patch(b, id, { title: "hijack" })).status).toBe(404);
    expect((await call(oneRoute.DELETE, "DELETE", "/x", { user: b, params: { id } })).status).toBe(404);
    const l = await list(b, "?q=secret");
    expect(l.body.stories).toEqual([]);
    expect(l.body.counts.total).toBe(0);
    const e = await call(exportRoute.GET, "GET", "/api/stories/export", { user: b });
    expect(e.body).not.toContain("secret");
    const row = await prisma.story.findUnique({ where: { id } });
    expect(row.title).not.toBe("hijack");
  });
});

describe("validation and caps", () => {
  const bad = [
    [{}, "originalText"],
    [{ originalText: "   " }, "originalText"],
    [{ originalText: "x".repeat(STORY_LIMITS.text + 1) }, "originalText"],
    [{ originalText: "a\u0000b" }, "originalText"],
    [{ originalText: "x", title: "t".repeat(121) }, "title"],
    [{ originalText: "x", tags: ["not_a_tag"] }, "tags"],
    [{ originalText: "x", tags: "conflict" }, "tags"],
    [{ originalText: "x", tags: ["going_beyond", "ownership", "leadership", "influence", "conflict", "disagree_commit", "failure_learning", "ambiguity", "prioritization", "deadline_pressure", "teamwork"] }, "tags"],
    [{ originalText: "x", questionKinds: ["CODING"] }, "questionKinds"],
    [{ originalText: "x", questionKinds: [] }, "questionKinds"],
    [{ originalText: "x", promptKey: "nope" }, "promptKey"],
  ];
  it.each(bad.map((b, i) => [i, ...b]))("create case %i → 400 invalid_input on the field", async (_i, body, field) => {
    const u = await makeUser();
    const r = await create(u, body);
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ error: "invalid_input", field });
    expect(typeof r.body.message).toBe("string");
  });

  it("a non-JSON body is a 400, not a 500", async () => {
    const u = await makeUser();
    expect((await create(u, "not json")).status).toBe(400);
  });

  const badPatch = [
    [{ originalText: "" }, "originalText"],
    [{ situation: "s".repeat(3001) }, "situation"],
    [{ result: 5 }, "result"],
    [{ impact: "i".repeat(301) }, "impact"],
    [{ workplace: "w".repeat(121) }, "workplace"],
    [{ roleAtTime: "r".repeat(121) }, "roleAtTime"],
    [{ happenedOn: "2024-13" }, "happenedOn"],
    [{ happenedOn: "24-03" }, "happenedOn"],
    [{ happenedOn: "2999-01" }, "happenedOn"],
    [{ happenedOn: "1900-01" }, "happenedOn"],
    [{ skills: Array.from({ length: 21 }, (_, i) => `s${i}`) }, "skills"],
    [{ skills: ["k".repeat(41)] }, "skills"],
    [{ status: "DONE" }, "status"],
    [{ pinned: "yes" }, "pinned"],
    [{}, "originalText"],
  ];
  it.each(badPatch.map((b, i) => [i, ...b]))("patch case %i → 400 on the field", async (_i, body, field) => {
    const u = await makeUser();
    const { body: c } = await create(u, { originalText: "x" });
    const r = await patch(u, c.story.id, body);
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ error: "invalid_input", field });
  });

  it("control characters are stripped and CRLF becomes LF", async () => {
    const u = await makeUser();
    const r = await create(u, { originalText: "Line\u0007 one\r\nLine two\u001b" , title: "T\u0001itle" });
    expect(r.body.story.originalText).toBe("Line one\nLine two");
    expect(r.body.story.title).toBe("Title");
  });

  it("unknown fields such as userId are ignored", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const { body } = await create(a, { originalText: "x", userId: b.id });
    expect((await prisma.story.findUnique({ where: { id: body.story.id } })).userId).toBe(a.id);
    const p = await patch(a, body.story.id, { userId: b.id, title: "ok" });
    expect(p.status).toBe(200);
    expect((await prisma.story.findUnique({ where: { id: body.story.id } })).userId).toBe(a.id);
  });

  it("the 300th story is allowed and the 301st is 409 story_limit", async () => {
    const u = await makeUser();
    await prisma.story.createMany({ data: Array.from({ length: STORY_LIMITS.perUser - 1 }, (_, i) => ({ userId: u.id, title: `t${i}`, originalText: "x" })) });
    expect((await create(u, { originalText: "number 300" })).status).toBe(201);
    const r = await create(u, { originalText: "number 301" });
    expect(r).toMatchObject({ status: 409, body: { error: "story_limit" } });
    expect(await prisma.story.count({ where: { userId: u.id } })).toBe(STORY_LIMITS.perUser);
    // Another user is unaffected.
    expect((await create(await makeUser(), { originalText: "fine" })).status).toBe(201);
  });

  it("writes are rate limited at 60 per 10 minutes per user; reads are not", async () => {
    const u = await makeUser();
    for (let i = 0; i < 60; i += 1) expect((await create(u, { originalText: `s${i}` })).status).toBe(201);
    const r = await create(u, { originalText: "one more" });
    expect(r.status).toBe(429);
    expect(r.body.error).toBe("rate_limited");
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await list(u)).status).toBe(200);
    expect((await create(await makeUser(), { originalText: "other user" })).status).toBe(201);
  });
});

describe("list: order, search, filters, counts, paging", () => {
  async function seed(u) {
    const mk = (data, minutesAgo) => prisma.story.create({ data: { userId: u.id, originalText: "plain", ...data, updatedAt: new Date(Date.now() - minutesAgo * 60_000) } });
    const old = await mk({ title: "Old pinned", pinned: true, tags: ["conflict"], questionKinds: ["BEHAVIORAL"] }, 300);
    const mid = await mk({ title: "Kafka outage", originalText: "The consumer lag grew.", tags: ["debugging", "reliability"], questionKinds: ["TECHNICAL"], status: "READY", skills: ["Apache Kafka"] }, 200);
    const recent = await mk({ title: "Mentored Sam", action: "I PAIRED with Sam every week", tags: ["mentoring"], questionKinds: ["BEHAVIORAL"] }, 100);
    const both = await mk({ title: "Design review", situation: "100% of traffic", tags: ["system_design", "influence"], questionKinds: ["BEHAVIORAL", "TECHNICAL"], status: "READY" }, 50);
    return { old, mid, recent, both };
  }

  it("sorts pinned first, then most recently updated; items have the list shape", async () => {
    const u = await makeUser();
    const s = await seed(u);
    const r = await list(u);
    expect(r.body.stories.map((x) => x.id)).toEqual([s.old.id, s.both.id, s.recent.id, s.mid.id]);
    expect(Object.keys(r.body.stories[0]).sort()).toEqual(["excerpt", "happenedOn", "id", "pinned", "questionKinds", "questionText", "status", "tags", "title", "updatedAt"]);
    expect(r.body.nextCursor).toBeNull();
  });

  it("counts cover all stories whatever the filter", async () => {
    const u = await makeUser();
    await seed(u);
    const r = await list(u, "?status=READY&tag=mentoring");
    expect(r.body.stories).toEqual([]);
    expect(r.body.counts).toMatchObject({ total: 4, draft: 2, ready: 2, byKind: { BEHAVIORAL: 3, TECHNICAL: 2 } });
    expect(r.body.counts.byTag).toMatchObject({ conflict: 1, debugging: 1, mentoring: 1, system_design: 1, going_beyond: 0 });
  });

  it("filters by tag, kind and status; unknown values are ignored", async () => {
    const u = await makeUser();
    const s = await seed(u);
    const ids = async (qs) => (await list(u, qs)).body.stories.map((x) => x.id);
    expect(await ids("?tag=debugging")).toEqual([s.mid.id]);
    expect(await ids("?kind=TECHNICAL")).toEqual([s.both.id, s.mid.id]);
    expect(await ids("?status=DRAFT")).toEqual([s.old.id, s.recent.id]);
    expect(await ids("?kind=TECHNICAL&status=READY&tag=system_design")).toEqual([s.both.id]);
    expect((await ids("?tag=bogus&kind=x&status=y")).length).toBe(4);
  });

  it("searches title, text, STAR fields and skills, case-insensitively, with literal % and _", async () => {
    const u = await makeUser();
    const s = await seed(u);
    const ids = async (q) => (await list(u, `?q=${encodeURIComponent(q)}`)).body.stories.map((x) => x.id);
    expect(await ids("kafka")).toEqual([s.mid.id]); // title + skill
    expect(await ids("CONSUMER LAG")).toEqual([s.mid.id]); // originalText
    expect(await ids("paired")).toEqual([s.recent.id]); // action
    expect(await ids("apache")).toEqual([s.mid.id]); // skill only
    expect(await ids("100%")).toEqual([s.both.id]); // literal %
    expect(await ids("_")).toEqual([]);
    expect(await ids("nothing like this")).toEqual([]);
  });

  it("pages 50 at a time with an offset cursor", async () => {
    const u = await makeUser();
    await prisma.story.createMany({ data: Array.from({ length: STORY_PAGE_SIZE + 5 }, (_, i) => ({ userId: u.id, title: `t${i}`, originalText: "x" })) });
    const first = await list(u);
    expect(first.body.stories).toHaveLength(STORY_PAGE_SIZE);
    expect(first.body.nextCursor).toBe(String(STORY_PAGE_SIZE));
    const second = await list(u, `?cursor=${first.body.nextCursor}`);
    expect(second.body.stories).toHaveLength(5);
    expect(second.body.nextCursor).toBeNull();
    const seen = new Set([...first.body.stories, ...second.body.stories].map((x) => x.id));
    expect(seen.size).toBe(STORY_PAGE_SIZE + 5);
  });

  it("the excerpt is at most 160 characters", async () => {
    const u = await makeUser();
    await create(u, { originalText: "word ".repeat(100) });
    const [item] = (await list(u)).body.stories;
    expect(item.excerpt.length).toBeLessThanOrEqual(160);
    expect(item.excerpt.endsWith("…")).toBe(true);
  });
});

describe("export", () => {
  it("is plain text, an attachment, with every story in STAR layout", async () => {
    const u = await makeUser();
    const { body } = await create(u, { originalText: "I fixed <b>the</b> bug", tags: ["debugging"] });
    await patch(u, body.story.id, { situation: "Checkout broke", action: "I bisected", result: "Fixed in 2h", impact: "Saved sales", happenedOn: "2025-06", workplace: "Acme", roleAtTime: "Engineer", skills: ["Go"], status: "READY", pinned: true });
    await create(u, { originalText: "Second story" });
    const r = await call(exportRoute.GET, "GET", "/api/stories/export", { user: u });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(r.headers.get("content-disposition")).toMatch(/^attachment; filename="careerplans-stories-\d{4}-\d{2}-\d{2}\.txt"$/);
    expect(r.headers.get("cache-control")).toContain("no-store");
    const t = r.body;
    expect(t).toContain("2 stories");
    expect(t).toContain("1. I fixed <b>the</b> bug  [Pinned]");
    expect(t).toContain("Status: Ready for interviews");
    expect(t).toContain("When: June 2025");
    expect(t).toContain("Where: Acme · Engineer");
    expect(t).toContain("Tags: Debugging");
    expect(t).toContain("Skills: Go");
    expect(t).toMatch(/Your story \(your own words\)\nI fixed <b>the<\/b> bug\n/);
    expect(t).toMatch(/Situation\nCheckout broke\n\nAction\nI bisected\n\nResult\nFixed in 2h\n\nImpact\nSaved sales\n/);
    expect(t).not.toMatch(/^Task$/m); // empty fields are left out
    expect(t).toContain("2. Second story");
    expect(t.indexOf("1. I fixed")).toBeLessThan(t.indexOf("2. Second"));
  });

  it("works with no stories", async () => {
    const u = await makeUser();
    const r = await call(exportRoute.GET, "GET", "/api/stories/export", { user: u });
    expect(r.status).toBe(200);
    expect(r.body).toContain("No stories yet.");
  });
});

describe("privacy", () => {
  it("stories are deleted with the account (cascade)", async () => {
    const u = await makeUser();
    await create(u, { originalText: "goes away" });
    expect((await deleteUserAccount({ userId: u.id })).ok).toBe(true);
    expect(await prisma.story.count({ where: { userId: u.id } })).toBe(0);
  });

  it("an unexpected failure is a 500 whose log has no story text", async () => {
    const u = await makeUser();
    const calls = [];
    for (const level of ["warn", "error", "critical"]) vi.spyOn(logger, level).mockImplementation((...args) => calls.push(args));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const secret = "SECRET-STORY-TEXT-about-my-manager";
    // Make the insert fail inside Prisma with the story text in its arguments.
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async () => {
      throw new Error(`Invalid prisma.story.create() invocation: { originalText: "${secret}" }`);
    });
    const r = await create(u, { originalText: secret });
    expect(r.status).toBe(500);
    expect(r.body.error).toBe("server_error");
    expect(calls.length).toBeGreaterThan(0);
    expect(JSON.stringify(calls)).not.toContain("SECRET-STORY-TEXT");
    expect(JSON.stringify(r.body)).not.toContain("SECRET-STORY-TEXT");
  });

  it("the normal flows never log", async () => {
    const u = await makeUser();
    const calls = [];
    for (const level of ["warn", "error", "critical"]) vi.spyOn(logger, level).mockImplementation((...args) => calls.push(args));
    const { body } = await create(u, { originalText: "private words" });
    await patch(u, body.story.id, { situation: "more private words" });
    await list(u, "?q=private");
    await call(exportRoute.GET, "GET", "/api/stories/export", { user: u });
    await patch(u, body.story.id, { happenedOn: "2999-01" });
    await call(oneRoute.DELETE, "DELETE", "/x", { user: u, params: { id: body.story.id } });
    expect(calls).toEqual([]);
  });
});
