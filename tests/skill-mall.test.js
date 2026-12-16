// Skill Mall v1 (owner request 2026-12-16, TEAM-BRIEF "SKILL MALL v1"): the card catalog, levels from the user's
// stories, the cart (cap, admins exempt, owner-scoped), AI sample answers from the user's own stories (unsupported
// facts blanked, example answer with no stories, limits), and the coach's card fit on rephrase. AI_MOCK=1.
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
import { STORY_PROMPTS, STORY_TAGS } from "#lib/catalog/stories.js";
import { SKILL_CARDS, SKILL_CARD_BY_KEY, SKILL_CART_MAX, cardLevel, isSkillCard } from "#lib/catalog/skill-cards.js";
import { readFileSync } from "node:fs";
import { SAMPLE_AI_FEATURE, SAMPLE_DAILY_LIMIT, pickSampleStories } from "#lib/mall/service.js";
import { buildSamplePrompt } from "#lib/ai/prompts/skill-sample.js";
import { makeUser, prisma, resetDb } from "./support/db.js";
import * as listRoute from "@/app/api/stories/route.js";
import * as rephraseRoute from "@/app/api/stories/[id]/rephrase/route.js";
import * as mallRoute from "@/app/api/mall/route.js";
import * as cartRoute from "@/app/api/mall/cart/[key]/route.js";
import * as cardRoute from "@/app/api/mall/cards/[key]/route.js";
import * as sampleRoute from "@/app/api/mall/cards/[key]/sample/route.js";

// CardArt.js is JSX (not importable here): read its motif names from the source.
const CARD_ART_KEYS = [...readFileSync(new URL("../src/components/mall/CardArt.js", import.meta.url), "utf8").matchAll(/^  ([a-z]+): \($/gm)].map((m) => m[1]);

describe("card catalog", () => {
  it("has one card per Story Bank tag, each complete, with a real picture", () => {
    expect(SKILL_CARDS.map((c) => c.key)).toEqual(STORY_TAGS.map((t) => t.key));
    for (const c of SKILL_CARDS) {
      expect(c.means.length, c.key).toBeGreaterThan(40);
      expect(c.lookFor.length, c.key).toBe(3);
      expect(c.questions.length, c.key).toBeGreaterThanOrEqual(3);
      expect(c.phrases.length, c.key).toBe(5);
      expect(c.words.length, c.key).toBe(5);
      expect(c.grammar.length, c.key).toBe(2);
      for (const p of c.phrases) expect(p.en && !("zh" in p), `${c.key} ${p.en}`).toBeTruthy();
      for (const w of c.words) expect(w.en && w.meaning && !("zh" in w), `${c.key} ${w.en}`).toBeTruthy();
      expect(CARD_ART_KEYS, c.key).toContain(c.art);
      expect(c.tone).toBeGreaterThanOrEqual(1);
      expect(c.tone).toBeLessThanOrEqual(6);
      expect(c.phrases.join("") + c.means).not.toMatch(/!/); // no exclamation marks (UX copy rule)
    }
  });

  it("starts each card's questions with its Story Bank prompts", () => {
    for (const pr of STORY_PROMPTS) expect(SKILL_CARD_BY_KEY[pr.tag].questions).toContain(pr.text);
    expect(isSkillCard("leadership")).toBe(true);
    expect(isSkillCard("constructor")).toBe(false);
  });

  it("levels come from the stories: started, polished, interview ready", () => {
    expect(cardLevel([])).toBe(0);
    expect(cardLevel([{ status: "DRAFT" }])).toBe(1);
    expect(cardLevel([{ status: "DRAFT", finalText: "x" }])).toBe(2);
    expect(cardLevel([{ status: "DRAFT", action: "x" }, { status: "READY" }])).toBe(3);
  });

  it("the sample prompt fences each story and puts the card's stories first", () => {
    const rows = [
      { id: "a", title: "Other", tags: ["debugging"], originalText: "Fixed a bug.", finalText: null },
      { id: "b", title: "Led it", tags: ["leadership"], originalText: "rough", finalText: "I led the launch." },
    ];
    const picked = pickSampleStories(rows, "leadership");
    expect(picked.map((s) => s.id)).toEqual(["b", "a"]);
    expect(picked[0].text).toBe("I led the launch.");
    const prompt = buildSamplePrompt({ card: SKILL_CARD_BY_KEY.leadership, stories: picked });
    expect(prompt.messages[0].content).toMatch(/<data_[0-9a-f]{16} label="story_1">\nTitle: Led it/);
    expect(prompt.system).toContain("Never invent");
  });
});

const ORIGIN = "http://localhost:3000";
async function call(handler, method, { user, body, params = {} } = {}) {
  const headers = { "content-type": "application/json", origin: ORIGIN };
  if (user) headers["x-test-user"] = user.id;
  const res = await handler(new Request(`${ORIGIN}/api/mall/x`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { params: Promise.resolve(params) });
  return { status: res.status, body: await res.json() };
}
const aiUser = (extra = {}) => makeUser({ aiDailyBudgetCents: 500, ...extra });
async function story(user, body) {
  return (await call(listRoute.POST, "POST", { user, body })).body.story.id;
}

const savedEnv = {};
beforeEach(async () => {
  await resetDb();
  await prisma.$executeRawUnsafe('TRUNCATE "AiCall" CASCADE');
  _resetRateLimits();
  for (const k of ["AI_MOCK", "ANTHROPIC_API_KEY"]) savedEnv[k] = process.env[k];
  process.env.AI_MOCK = "1";
});
afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.restoreAllMocks();
});

describe("GET /api/mall and the cart", () => {
  it("counts each card's stories and level from the user's own stories only", async () => {
    const user = await aiUser();
    const other = await aiUser();
    await story(user, { originalText: "I led the launch.", tags: ["leadership"] });
    const ready = await story(user, { originalText: "I led the migration.", tags: ["leadership", "migration"] });
    await prisma.story.update({ where: { id: ready }, data: { status: "READY" } });
    await story(other, { originalText: "Their conflict story.", tags: ["conflict"] });
    const res = await call(mallRoute.GET, "GET", { user });
    expect(res.status).toBe(200);
    expect(res.body.progress.leadership).toEqual({ stories: 2, level: 3 });
    expect(res.body.progress.migration).toEqual({ stories: 1, level: 3 });
    expect(res.body.progress.conflict).toEqual({ stories: 0, level: 0 });
    expect(res.body.collected).toBe(2);
    expect(res.body.total).toBe(SKILL_CARDS.length);
  });

  it("adds and removes cards idempotently, stops at the cap, and exempts admins", async () => {
    const user = await aiUser();
    expect((await call(cartRoute.PUT, "PUT", { user, params: { key: "leadership" } })).body.cart).toEqual(["leadership"]);
    expect((await call(cartRoute.PUT, "PUT", { user, params: { key: "leadership" } })).body.cart).toEqual(["leadership"]);
    expect((await call(cartRoute.PUT, "PUT", { user, params: { key: "nope" } })).status).toBe(404);
    const keys = SKILL_CARDS.map((c) => c.key).filter((k) => k !== "leadership").slice(0, SKILL_CART_MAX - 1);
    for (const key of keys) await call(cartRoute.PUT, "PUT", { user, params: { key } });
    const full = await call(cartRoute.PUT, "PUT", { user, params: { key: "security" } });
    expect(full.status).toBe(409);
    expect(full.body.error).toBe("cart_full");
    expect((await call(cartRoute.DELETE, "DELETE", { user, params: { key: "leadership" } })).body.cart).not.toContain("leadership");
    const admin = await aiUser({ role: "ADMIN" });
    for (const c of SKILL_CARDS.slice(0, SKILL_CART_MAX + 1)) expect((await call(cartRoute.PUT, "PUT", { user: admin, params: { key: c.key } })).status).toBe(200);
    // Owner-scoped: the user's cart doesn't show the admin's cards.
    expect((await call(mallRoute.GET, "GET", { user })).body.cart).toHaveLength(SKILL_CART_MAX - 1);
  });

  it("a card's detail lists only the user's stories with its tag", async () => {
    const user = await aiUser();
    const id = await story(user, { originalText: "I led the launch.", tags: ["leadership"] });
    await story(user, { originalText: "A bug.", tags: ["debugging"] });
    const res = await call(cardRoute.GET, "GET", { user, params: { key: "leadership" } });
    expect(res.body.stories.map((s) => s.id)).toEqual([id]);
    expect(res.body.totalStories).toBe(2);
    expect(res.body.sample).toBeNull();
    expect((await call(cardRoute.GET, "GET", { user, params: { key: "nope" } })).status).toBe(404);
  });
});

describe("POST /api/mall/cards/:key/sample", () => {
  it("writes a sample from the user's own story, blanks a fact the stories don't have, and saves it", async () => {
    const user = await aiUser();
    const other = await aiUser();
    await story(other, { originalText: "Someone else's leadership story.", tags: ["leadership"] });
    const id = await story(user, { originalText: "Checkout timed out at peak. I added an index. __sampleclaim__", tags: ["debugging"] });
    const res = await call(sampleRoute.POST, "POST", { user, params: { key: "leadership" } });
    expect(res.status).toBe(200);
    expect(res.body.sample.text).toBe("Checkout timed out at peak. I took the lead on the fix and ___. It saved ___. As a result, ___.");
    expect(res.body.sample.basedOn).toEqual([{ id, title: "Checkout timed out at peak" }]);
    expect(res.body.sample.generic).toBe(false);
    const detail = await call(cardRoute.GET, "GET", { user, params: { key: "leadership" } });
    expect(detail.body.sample.text).toBe(res.body.sample.text);
  });

  it("with no stories, gives an example answer with blanks", async () => {
    const user = await aiUser();
    const res = await call(sampleRoute.POST, "POST", { user, params: { key: "conflict" } });
    expect(res.body.sample.generic).toBe(true);
    expect(res.body.sample.basedOn).toEqual([]);
    expect(res.body.sample.text).toContain("___");
  });

  it("is refused with a $0 budget, and limited per day for users but not admins", async () => {
    const broke = await makeUser({ aiDailyBudgetCents: 0 });
    expect((await call(sampleRoute.POST, "POST", { user: broke, params: { key: "conflict" } })).body.error).toBe("ai_story_unavailable");
    const seed = (userId) => prisma.aiCall.createMany({ data: Array.from({ length: SAMPLE_DAILY_LIMIT }, () => ({ userId, feature: SAMPLE_AI_FEATURE, model: "mock-1", outcome: "ok" })) });
    const user = await aiUser();
    await seed(user.id);
    const blocked = await call(sampleRoute.POST, "POST", { user, params: { key: "conflict" } });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toBe("sample_daily_limit");
    const admin = await aiUser({ role: "ADMIN" });
    await seed(admin.id);
    expect((await call(sampleRoute.POST, "POST", { user: admin, params: { key: "conflict" } })).status).toBe(200);
  });
});

describe("rephrase: does the story fit its card?", () => {
  const rephrase = (user, id, body) => call(rephraseRoute.POST, "POST", { user, body, params: { id } });
  it("fits, doesn't fit (with a better card), or no card named", async () => {
    const user = await aiUser();
    const id = await story(user, { originalText: "I led the launch.", tags: ["leadership"] });
    const fits = await rephrase(user, id, { text: "I led the launch.", card: "leadership" });
    expect(fits.body.rephrase.fit).toMatchObject({ card: "leadership", verdict: "fits" });
    expect(fits.body.rephrase.cardTips).toEqual(["Say what you decided, and why."]);
    const off = await rephrase(user, id, { text: "We argued about the design. __offcard__", card: "leadership" });
    expect(off.body.rephrase.fit).toMatchObject({ card: "leadership", verdict: "no", best: ["conflict"] });
    expect(off.body.rephrase.cardTips).toEqual([]);
    const none = await rephrase(user, id, { text: "I led the launch." });
    expect(none.body.rephrase.fit).toMatchObject({ card: null, verdict: null });
    expect((await rephrase(user, id, { text: "x", card: "nope" })).status).toBe(400);
  });
});
