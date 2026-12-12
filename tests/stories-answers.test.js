// Coach Q&A (owner request 2026-12-10): follow-up questions, answers, rephrasing. Real test DB, AI_MOCK=1
// with the story-questions / story-rephrase fixtures; only the session guard is stubbed. Covers saving
// answers (and the original words of a rephrase), owner scoping, the per-story cap, "Ask me more" not
// repeating questions, skip, rephrase flagging invented facts without saving anything, answers counting as
// the user's own words in the next draft, the daily limits (admins exempt), budget gating and the export.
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
import { ANSWER_LIMITS, QA_AI_FEATURES, QA_DAILY_LIMITS, validateAnswer } from "#lib/stories/answers-shared.js";
import { formatStory } from "#lib/stories/export.js";
import { allStoriesForExport } from "#lib/stories/service.js";
import { makeUser, prisma, resetDb } from "./support/db.js";
import * as listRoute from "@/app/api/stories/route.js";
import * as polishRoute from "@/app/api/stories/[id]/polish/route.js";
import * as answersRoute from "@/app/api/stories/[id]/answers/route.js";
import * as answerRoute from "@/app/api/stories/[id]/answers/[answerId]/route.js";
import * as rephraseRoute from "@/app/api/stories/[id]/answers/rephrase/route.js";
import * as questionsRoute from "@/app/api/stories/[id]/questions/route.js";

const ORIGIN = "http://localhost:3000";
async function call(handler, method, { user, body, params = {} } = {}) {
  const headers = { "content-type": "application/json", origin: ORIGIN };
  if (user) headers["x-test-user"] = user.id;
  const res = await handler(new Request(`${ORIGIN}/api/stories/x`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { params: Promise.resolve(params) });
  return { status: res.status, body: await res.json() };
}
const aiUser = (extra = {}) => makeUser({ aiDailyBudgetCents: 500, ...extra });
async function story(user, originalText = "Checkout timed out at peak. I added an index and a cache.") {
  return (await call(listRoute.POST, "POST", { user, body: { originalText } })).body.story.id;
}
const save = (user, id, body) => call(answersRoute.POST, "POST", { user, body, params: { id } });
const list = (user, id) => call(answersRoute.GET, "GET", { user, params: { id } });
const ask = (user, id) => call(questionsRoute.POST, "POST", { user, body: {}, params: { id } });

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

describe("validation", () => {
  it("needs a question and an answer, plain text, within the caps; keeps the original only when it differs", () => {
    expect(validateAnswer({ question: "Q?", answer: "  " })).toMatchObject({ ok: false, field: "answer" });
    expect(validateAnswer({ answer: "A" })).toMatchObject({ ok: false, field: "question" });
    expect(validateAnswer({ question: "Q?", answer: "a".repeat(ANSWER_LIMITS.answer + 1) })).toMatchObject({ ok: false, field: "answer" });
    expect(validateAnswer({ question: "Q?", answer: "x\u0000" })).toMatchObject({ ok: false });
    expect(validateAnswer({ question: "Q?", answer: "Same", originalAnswer: "Same" }).value.originalAnswer).toBeNull();
    expect(validateAnswer({ question: "Q?", answer: "Better", originalAnswer: "Mine" }).value.originalAnswer).toBe("Mine");
  });
});

describe("answers", () => {
  it("save, list, edit and delete; the original words of a rephrase are kept", async () => {
    const u = await aiUser();
    const id = await story(u);
    const r = await save(u, id, { question: "What did you measure?", answer: "p99 went from 4 s to 300 ms.", originalAnswer: "p99 4s -> 300ms" });
    expect(r.status).toBe(201);
    expect(r.body.answer).toMatchObject({ question: "What did you measure?", answer: "p99 went from 4 s to 300 ms.", originalAnswer: "p99 4s -> 300ms" });
    const aid = r.body.answer.id;
    expect((await list(u, id)).body.answers).toHaveLength(1);
    const p = await call(answerRoute.PATCH, "PATCH", { user: u, body: { answer: "p99 dropped to 300 ms." }, params: { id, answerId: aid } });
    expect(p.body.answer.answer).toBe("p99 dropped to 300 ms.");
    expect((await call(answerRoute.DELETE, "DELETE", { user: u, params: { id, answerId: aid } })).status).toBe(200);
    expect((await list(u, id)).body.answers).toEqual([]);
  });

  it("another user can't read, add, edit or delete answers (404)", async () => {
    const a = await aiUser();
    const b = await aiUser();
    const id = await story(a);
    const aid = (await save(a, id, { question: "Q?", answer: "Mine." })).body.answer.id;
    expect((await list(b, id)).status).toBe(404);
    expect((await save(b, id, { question: "Q?", answer: "Theirs." })).status).toBe(404);
    expect((await call(answerRoute.PATCH, "PATCH", { user: b, body: { answer: "x" }, params: { id, answerId: aid } })).status).toBe(404);
    expect((await call(answerRoute.DELETE, "DELETE", { user: b, params: { id, answerId: aid } })).status).toBe(404);
    expect(await prisma.storyAnswer.count()).toBe(1);
  });

  it("caps answers per story (409 answer_limit)", async () => {
    const u = await aiUser();
    const id = await story(u);
    await prisma.storyAnswer.createMany({ data: Array.from({ length: ANSWER_LIMITS.perStory }, (_, i) => ({ storyId: id, userId: u.id, question: `Q${i}`, answer: "A" })) });
    const r = await save(u, id, { question: "One more?", answer: "A" });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("answer_limit");
  });

  it("deleting the story deletes its answers", async () => {
    const u = await aiUser();
    const id = await story(u);
    await save(u, id, { question: "Q?", answer: "A." });
    await prisma.story.delete({ where: { id } });
    expect(await prisma.storyAnswer.count()).toBe(0);
  });
});

describe("follow-up questions", () => {
  it("Ask me more adds new questions, never repeats one pending or answered; saving or skipping removes it", async () => {
    const u = await aiUser();
    const id = await story(u);
    const first = await ask(u, id);
    expect(first.status).toBe(200);
    expect(first.body.pending).toHaveLength(3);
    const q0 = first.body.pending[0];
    const second = await ask(u, id);
    expect(new Set(second.body.pending).size).toBe(second.body.pending.length);
    expect(second.body.pending).toHaveLength(ANSWER_LIMITS.pending);
    const saved = await save(u, id, { question: q0, answer: "I wrote the index migration myself." });
    expect(saved.body.pending).not.toContain(q0);
    const q1 = saved.body.pending[0];
    const skipped = await call(questionsRoute.DELETE, "DELETE", { user: u, body: { question: q1 }, params: { id } });
    expect(skipped.body.pending).not.toContain(q1);
    expect((await list(u, id)).body.pending).toEqual(skipped.body.pending);
  });

  it("with no AI key on the server, says so (503 ai_not_configured), not that the account lacks AI", async () => {
    delete process.env.AI_MOCK;
    delete process.env.ANTHROPIC_API_KEY;
    const admin = await aiUser({ role: "ADMIN" });
    const r = await ask(admin, await story(admin));
    expect(r.status).toBe(503);
    expect(r.body.error).toBe("ai_not_configured");
  });

  it("needs AI budget (403) and a story with words (400)", async () => {
    const noAi = await makeUser({ aiDailyBudgetCents: 0 });
    expect((await ask(noAi, await story(noAi))).body.error).toBe("ai_story_unavailable");
    const u = await aiUser();
    const id = await story(u);
    await prisma.story.update({ where: { id }, data: { originalText: "" } });
    expect((await ask(u, id)).status).toBe(400);
  });
});

describe("rephrase", () => {
  it("returns a rephrase and saves nothing", async () => {
    const u = await aiUser();
    const id = await story(u);
    const r = await call(rephraseRoute.POST, "POST", { user: u, body: { question: "What did you do?", answer: "i add index and cache" }, params: { id } });
    expect(r.status).toBe(200);
    expect(r.body.text).toMatch(/index and cache/);
    expect(r.body.newClaims).toEqual([]);
    expect(await prisma.storyAnswer.count()).toBe(0);
  });

  it("flags a fact the user didn't write", async () => {
    const u = await aiUser();
    const id = await story(u);
    const r = await call(rephraseRoute.POST, "POST", { user: u, body: { question: "Q?", answer: "I fixed the slow query. __rephraseclaim__" }, params: { id } });
    expect(r.body.newClaims.join(" ")).toMatch(/25/);
  });

  it("daily limits apply to users, not to admins", async () => {
    const u = await aiUser();
    const admin = await aiUser({ role: "ADMIN" });
    for (const who of [u, admin]) {
      await prisma.aiCall.createMany({ data: Array.from({ length: QA_DAILY_LIMITS.rephrase }, () => ({ userId: who.id, feature: QA_AI_FEATURES.rephrase, model: "mock-1", outcome: "ok", costMicros: 0 })) });
    }
    const body = { question: "Q?", answer: "I fixed it." };
    const blocked = await call(rephraseRoute.POST, "POST", { user: u, body, params: { id: await story(u) } });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toBe("coach_daily_limit");
    expect((await call(rephraseRoute.POST, "POST", { user: admin, body, params: { id: await story(admin) } })).status).toBe(200);
  });
});

describe("answers are the user's own words", () => {
  it("the next draft may use a fact from an answer without flagging it", async () => {
    const u = await aiUser();
    const id = await story(u, "Checkout timed out at peak. __newclaim__");
    // Without the answer, the mock's invented "40 engineers" and "30%" are flagged.
    const before = await call(polishRoute.POST, "POST", { user: u, body: {}, params: { id } });
    expect(before.body.session.rounds.at(-1).newClaims.map((c) => c.text).join(" ")).toMatch(/30%/);
    await save(u, id, { question: "What changed?", answer: "I led a team of 40 engineers and we cut costs by 30%." });
    const after = await call(polishRoute.POST, "POST", { user: u, body: {}, params: { id } });
    expect(after.body.session.rounds.at(-1).newClaims).toEqual([]);
  });

  it("the export includes the questions and answers", async () => {
    const u = await aiUser();
    const id = await story(u);
    await save(u, id, { question: "What did you measure?", answer: "p99 latency." });
    const [s] = await allStoriesForExport(u.id);
    expect(formatStory(s, 1)).toContain("Q: What did you measure?\nA: p99 latency.");
  });
});
