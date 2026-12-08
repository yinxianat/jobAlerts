// DQ-3: stories saved from the Daily Questions feed. `originalText` may be empty only when
// `questionText` is set; `createStory(user, {...})` is idempotent per sourceQuestionId and keeps the
// 300 cap; list cards get questionText with an empty excerpt; polish needs an answer (400 originalText);
// the question is prompt context but never part of the user's corpus; the export includes the question.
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
import { userCorpus } from "#lib/stories/polish.js";
import { buildPolishPrompt } from "#lib/ai/prompts/story-polish.js";
import { STORY_LIMITS, deriveTitle, validateStoryCreate, validateStoryPatch } from "#lib/stories/validate.js";
import { toForm, validateForm } from "#lib/stories/form.js";
import { formatStory } from "#lib/stories/export.js";
import { makeUser, prisma, resetDb } from "./support/db.js";
import * as listRoute from "@/app/api/stories/route.js";
import * as oneRoute from "@/app/api/stories/[id]/route.js";
import * as exportRoute from "@/app/api/stories/export/route.js";
import * as polishRoute from "@/app/api/stories/[id]/polish/route.js";

const ORIGIN = "http://localhost:3000";
async function call(handler, method, { user, body, params = {}, path = "/api/stories" } = {}) {
  const headers = { "content-type": "application/json", origin: ORIGIN };
  if (user) headers["x-test-user"] = user.id;
  const res = await handler(new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { params: Promise.resolve(params) });
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return { status: res.status, body: text };
  }
}
const Q = "Tell me about a time you disagreed with your manager about a technical decision.";
const fromFeed = (user, extra = {}) => createStory(user, { title: null, originalText: "", questionText: Q, sourceQuestionId: "q_1", tags: ["conflict"], questionKinds: ["BEHAVIORAL"], promptKey: "feed", ...extra });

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
});

describe("createStory for the feed", () => {
  it("creates an unanswered story from a question, titled from the question", async () => {
    const u = await makeUser();
    const r = await fromFeed(u);
    expect(r.created).toBe(true);
    expect(r.story).toMatchObject({ originalText: "", questionText: Q, sourceQuestionId: "q_1", tags: ["conflict"], questionKinds: ["BEHAVIORAL"], promptKey: "feed", status: "DRAFT" });
    expect(r.story.title).toBe(deriveTitle("", Q));
    expect(r.story.title.length).toBeLessThanOrEqual(STORY_LIMITS.title);
  });

  it("is idempotent per question (a second save returns the existing story), per user", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const first = await fromFeed(a);
    const again = await fromFeed(a.id, { originalText: "different" });
    expect(again).toMatchObject({ created: false, story: { id: first.story.id, originalText: "" } });
    const [x, y] = await Promise.all([fromFeed(b, { sourceQuestionId: "q_2" }), fromFeed(b, { sourceQuestionId: "q_2" })]);
    expect(x.story.id).toBe(y.story.id);
    expect(await prisma.story.count({ where: { userId: b.id } })).toBe(1);
  });

  it("keeps the 300 cap and the answer-or-question rule; caps the question at 300", async () => {
    const u = await makeUser();
    await prisma.story.createMany({ data: Array.from({ length: STORY_LIMITS.perUser }, (_, i) => ({ userId: u.id, title: `t${i}`, originalText: "x" })) });
    await expect(fromFeed(u)).rejects.toMatchObject({ status: 409, code: "story_limit" });
    const v = await makeUser();
    await expect(createStory(v, { originalText: "  " })).rejects.toMatchObject({ status: 400, code: "invalid_input", extra: { field: "originalText" } });
    const long = await createStory(v, { originalText: "", questionText: "q".repeat(400) });
    expect(long.story.questionText).toHaveLength(300);
    const answered = await createStory(v, { originalText: "My answer", questionText: Q, sourceQuestionId: "q_9" });
    expect(answered.story.originalText).toBe("My answer");
  });
});

describe("API rules for question stories", () => {
  it("POST accepts an empty text only with questionText (≤ 300)", async () => {
    const u = await makeUser();
    expect((await call(listRoute.POST, "POST", { user: u, body: { originalText: "", questionText: Q } })).status).toBe(201);
    expect((await call(listRoute.POST, "POST", { user: u, body: { originalText: "" } })).body).toMatchObject({ error: "invalid_input", field: "originalText" });
    expect((await call(listRoute.POST, "POST", { user: u, body: { questionText: "q".repeat(301) } })).body).toMatchObject({ error: "invalid_input", field: "questionText" });
  });

  it("PATCH may clear the answer only on a question story", async () => {
    const u = await makeUser();
    const q = (await fromFeed(u)).story;
    expect((await call(oneRoute.PATCH, "PATCH", { user: u, body: { originalText: "I pushed back." }, params: { id: q.id } })).body.story.originalText).toBe("I pushed back.");
    expect((await call(oneRoute.PATCH, "PATCH", { user: u, body: { originalText: "" }, params: { id: q.id } })).body.story.originalText).toBe("");
    const plain = (await createStory(u, { originalText: "A plain story" })).story;
    const r = await call(oneRoute.PATCH, "PATCH", { user: u, body: { originalText: "" }, params: { id: plain.id } });
    expect(r).toMatchObject({ status: 400, body: { error: "invalid_input", field: "originalText" } });
    // A cleared title is derived from the question when there's no answer.
    const t = await call(oneRoute.PATCH, "PATCH", { user: u, body: { title: "" }, params: { id: q.id } });
    expect(t.body.story.title).toBe(deriveTitle("", Q));
  });

  it("list cards carry questionText with an empty excerpt; search finds the question", async () => {
    const u = await makeUser();
    await fromFeed(u);
    const r = await call(listRoute.GET, "GET", { user: u, path: "/api/stories?q=manager" });
    expect(r.body.stories).toHaveLength(1);
    expect(r.body.stories[0]).toMatchObject({ excerpt: "", questionText: Q });
  });

  it("polish needs an answer: 400 originalText and no AI call, then works once answered", async () => {
    const u = await makeUser({ aiDailyBudgetCents: 500 });
    const q = (await fromFeed(u)).story;
    const r = await call(polishRoute.POST, "POST", { user: u, body: {}, params: { id: q.id } });
    expect(r).toMatchObject({ status: 400, body: { error: "invalid_input", field: "originalText", message: "Write your answer first." } });
    expect(await prisma.aiCall.count()).toBe(0);
    await call(oneRoute.PATCH, "PATCH", { user: u, body: { originalText: "I wrote a design doc and we agreed." }, params: { id: q.id } });
    const ok = await call(polishRoute.POST, "POST", { user: u, body: {}, params: { id: q.id } });
    expect(ok.status).toBe(200);
  });

  it("the question is prompt context but never the user's corpus", () => {
    const story = { originalText: "I wrote a design doc.", questionText: "Tell me about Kafka at Stripe." };
    expect(userCorpus(story, [], null).map((p) => p.text).join(" ")).not.toContain("Kafka");
    const p = buildPolishPrompt({ story });
    expect(p.messages[0].content).toContain('label="interview_question"');
    expect(p.messages[0].content).toContain("take no facts from it");
  });

  it("the export includes the question, and 'Not answered yet' for an empty answer", async () => {
    const u = await makeUser();
    await fromFeed(u);
    const r = await call(exportRoute.GET, "GET", { user: u, path: "/api/stories/export" });
    expect(r.body).toContain(`Question: ${Q}`);
    expect(r.body).toMatch(/Your answer \(your own words\)\nNot answered yet\./);
    expect(formatStory({ title: "t", originalText: "x", questionKinds: [], tags: [], skills: [], status: "DRAFT" }, 1)).not.toContain("Question:");
  });
});

describe("client-side helpers for question stories", () => {
  it("validators and the editor form allow an empty answer only with a question", () => {
    expect(validateStoryCreate({ questionText: Q })).toMatchObject({ ok: true, data: { originalText: "", questionText: Q } });
    expect(validateStoryCreate({ originalText: "" }).ok).toBe(false);
    expect(validateStoryPatch({ originalText: "" }).ok).toBe(false);
    expect(validateStoryPatch({ originalText: "" }, { allowEmptyText: true })).toEqual({ ok: true, changes: { originalText: "" } });
    const qForm = toForm({ originalText: "", questionText: Q, questionKinds: ["BEHAVIORAL"] });
    expect(qForm.questionText).toBe(Q);
    expect(validateForm(qForm).originalText).toBeUndefined();
    expect(validateForm(toForm({ originalText: "", questionKinds: ["BEHAVIORAL"] })).originalText).toBeDefined();
  });
});
