// ADMIN LIMIT POLICY in the Story Bank (owner decision 2026-12-08): admins are exempt from the 300-story
// cap, the 60-writes/10-min limit (they use the 60/minute burst rail instead) and the polish limits
// (6 rounds per session, 20 per day). They keep budget gating, the burst rail and the fact checks.
// Each exemption is paired with the regular user's limit.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/auth/guards.js", async () => {
  const { default: prisma } = await import("#lib/db.js");
  return {
    requireUser: async (request) => {
      const id = request.headers.get("x-test-user");
      const user = id ? await prisma.user.findUnique({ where: { id } }) : null;
      if (!user) return { response: Response.json({ error: "unauthenticated", message: "x" }, { status: 401 }) };
      return { user, session: { id: "s", scope: "full" } };
    },
  };
});

import { _resetRateLimits } from "#lib/rate-limit.js";
import { createStory } from "#lib/stories/service.js";
import { STORY_LIMITS } from "#lib/stories/validate.js";
import { POLISH_DAILY_LIMIT, POLISH_MAX_ROUNDS, STORY_AI_FEATURES } from "#lib/stories/polish-shared.js";
import { makeUser, prisma, resetDb } from "./support/db.js";
import * as listRoute from "@/app/api/stories/route.js";
import * as polishRoute from "@/app/api/stories/[id]/polish/route.js";
import * as acceptRoute from "@/app/api/stories/[id]/polish/accept/route.js";

const ORIGIN = "http://localhost:3000";
async function call(handler, method, { user, body, params = {} } = {}) {
  const headers = { "content-type": "application/json", origin: ORIGIN };
  if (user) headers["x-test-user"] = user.id;
  const res = await handler(new Request(`${ORIGIN}/api/stories`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { params: Promise.resolve(params) });
  return { status: res.status, body: await res.json() };
}
const admin = (extra = {}) => makeUser({ role: "ADMIN", aiDailyBudgetCents: 500, ...extra });
const regular = (extra = {}) => makeUser({ aiDailyBudgetCents: 500, ...extra });
const create = (user, text = "note") => call(listRoute.POST, "POST", { user, body: { originalText: text } });
const polish = (user, id, n = 0) => call(polishRoute.POST, "POST", { user, body: n ? { feedback: { chips: ["shorter"] } } : {}, params: { id } });
const fill = (user, n) => prisma.story.createMany({ data: Array.from({ length: n }, (_, i) => ({ userId: user.id, title: `t${i}`, originalText: "x" })) });

let savedMock;
beforeEach(async () => {
  await resetDb();
  await prisma.$executeRawUnsafe('TRUNCATE "AiCall" CASCADE');
  _resetRateLimits();
  savedMock = process.env.AI_MOCK;
  process.env.AI_MOCK = "1";
});
afterEach(() => {
  if (savedMock === undefined) delete process.env.AI_MOCK;
  else process.env.AI_MOCK = savedMock;
  vi.restoreAllMocks();
});

describe("300-story cap", () => {
  it("an admin can go past 300 stories (route and service, by row or by id); a regular user can't", async () => {
    const [a, r] = [await admin(), await regular()];
    await fill(a, STORY_LIMITS.perUser);
    await fill(r, STORY_LIMITS.perUser);
    expect((await create(a)).status).toBe(201);
    expect((await createStory(a.id, { originalText: "by id" })).created).toBe(true);
    expect((await createStory(a, { originalText: "by row" })).created).toBe(true);
    expect((await create(r)).body.error).toBe("story_limit");
    await expect(createStory(r.id, { originalText: "x" })).rejects.toMatchObject({ code: "story_limit" });
    expect(await prisma.story.count({ where: { userId: a.id } })).toBe(STORY_LIMITS.perUser + 3);
  });
});

describe("60 writes per 10 minutes", () => {
  it("an admin uses the 60/minute burst rail instead; a regular user is held to 60 per 10 minutes", async () => {
    const [a, r] = [await admin(), await regular()];
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    for (let i = 0; i < 60; i += 1) {
      expect((await create(a, `a${i}`)).status).toBe(201);
      expect((await create(r, `r${i}`)).status).toBe(201);
    }
    // Burst rail: the 61st admin write in the same minute is refused too.
    expect((await create(a, "a61")).status).toBe(429);
    now += 61_000;
    expect((await create(a, "a after a minute")).status).toBe(201);
    const held = await create(r, "r after a minute");
    expect(held.status).toBe(429);
    expect(held.body.error).toBe("rate_limited");
  });
});

describe("polish limits", () => {
  it("an admin can run more than 6 rounds and save the latest; a regular user gets polish_round_limit", async () => {
    const [a, r] = [await admin(), await regular()];
    const aid = (await create(a, "Shipped the cache.")).body.story.id;
    const rid = (await create(r, "Shipped the cache.")).body.story.id;
    for (let i = 0; i < POLISH_MAX_ROUNDS; i += 1) {
      expect((await polish(a, aid, i)).status).toBe(200);
      expect((await polish(r, rid, i)).status).toBe(200);
    }
    const seventh = await polish(a, aid, 1);
    expect(seventh.status).toBe(200);
    expect(seventh.body.session.round).toBe(POLISH_MAX_ROUNDS + 1);
    expect((await polish(r, rid, 1)).body.error).toBe("polish_round_limit");
    const saved = await call(acceptRoute.POST, "POST", { user: a, body: { round: POLISH_MAX_ROUNDS + 1 }, params: { id: aid } });
    expect(saved.status).toBe(200);
    expect(saved.body.story.originalText).toBe("Shipped the cache.");
  });

  it("an admin isn't held to 20 rounds a day; a regular user is", async () => {
    const [a, r] = [await admin(), await regular()];
    for (const u of [a, r]) {
      await prisma.aiCall.createMany({ data: Array.from({ length: POLISH_DAILY_LIMIT }, () => ({ userId: u.id, feature: STORY_AI_FEATURES.polish, model: "mock-1", outcome: "ok", costMicros: 0 })) });
    }
    expect((await polish(a, (await create(a)).body.story.id)).status).toBe(200);
    expect((await polish(r, (await create(r)).body.story.id)).body.error).toBe("polish_daily_limit");
  });

  it("admins keep budget gating and the fact checks", async () => {
    const zero = await admin({ aiDailyBudgetCents: 0 });
    expect((await polish(zero, (await create(zero)).body.story.id)).body.error).toBe("ai_story_unavailable");
    const a = await admin();
    const round = (await polish(a, (await create(a, "I fixed it __newclaim__")).body.story.id)).body.session.rounds[0];
    expect(round.newClaims.map((c) => c.text)).toEqual(["40 engineers", "30%"]);
  });
});
