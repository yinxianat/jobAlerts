// AI client, mock, pricing and budget (decision 3, Brief v1 changes 32 and 35). Never calls the real API:
// setup.js removes ANTHROPIC_API_KEY and every SDK call goes to a fake client.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("#lib/alerts.js", () => ({ alertError: vi.fn(async () => ({})), alertEvent: vi.fn(async () => ({})) }));

const prisma = (await import("#lib/db.js")).default;
const client = await import("#lib/ai/client.js");
const { costMicros, rateFor, worstCaseMicros } = await import("#lib/ai/pricing.js");
const budget = await import("#lib/ai/budget.js");
const { AiError } = await import("#lib/ai/errors.js");
const { resetDatabase, snapshotEnv, authEnv } = await import("./platform-helpers.js");

let restore;
beforeEach(async () => {
  restore = snapshotEnv();
  authEnv();
  delete process.env.AI_MOCK;
  for (const k of ["AI_DAILY_BUDGET_CENTS", "AI_ADMIN_DAILY_BUDGET_CENTS", "AI_GLOBAL_DAILY_BUDGET_CENTS", "AI_MODEL_STRONG", "AI_MODEL_FAST"]) delete process.env[k];
  await resetDatabase();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  client._setSdkClient(null);
  restore();
  vi.restoreAllMocks();
});

const settle = () => new Promise((r) => setTimeout(r, 50));
const user = (data = {}) => prisma.user.create({ data: { email: "ai@example.com", canonicalEmail: "ai@example.com", aiDailyBudgetCents: 500, ...data } });

function fakeSdk(responses) {
  const calls = [];
  const create = vi.fn(async (params, options) => {
    calls.push({ params, options });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  return { calls, sdk: { messages: { create }, beta: { messages: { create } } } };
}
const reply = (text, extra = {}) => ({ stop_reason: "end_turn", model: "claude-opus-5-5", content: [{ type: "thinking", thinking: "" }, { type: "text", text }], usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 500 }, ...extra });

describe("pricing (verified 2026-11-27)", () => {
  it("prices every usage component", () => {
    expect(rateFor("claude-opus-5-5")).toMatchObject({ input: 4, output: 20, cacheRead: 0.2, known: true });
    expect(costMicros("claude-opus-5-5", { inputTokens: 1_000_000 })).toBe(4_000_000);
    expect(costMicros("claude-opus-5-5", { outputTokens: 1000, cacheReadTokens: 10_000, cacheWriteTokens: 1000, webSearches: 2 })).toBe(20_000 + 2_000 + 5_000 + 20_000);
    expect(costMicros("claude-haiku-5-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(600_000);
    expect(rateFor("some-new-model").known).toBe(false);
  });
});

describe("runText", () => {
  it("strong tier: fallback beta, explicit effort, no sampling params; joins only text blocks; records the call", async () => {
    const u = await user();
    const { calls, sdk } = fakeSdk([reply("Hello")]);
    client._setSdkClient(sdk);
    const out = await client.runText({ tier: "strong", feature: "test", userId: u.id, system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 1000, effort: "medium" });
    expect(out.text).toBe("Hello");
    const { params, options } = calls[0];
    expect(params).toMatchObject({ model: "claude-opus-5-5", betas: ["server-side-fallback-2026-07-01"], fallbacks: "default", output_config: { effort: "medium" } });
    for (const banned of ["temperature", "top_p", "top_k", "thinking", "tool_choice"]) expect(params).not.toHaveProperty(banned);
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.maxRetries).toBe(0); // 120 s attempt: no retry fits the 120 s default deadline
    await settle();
    const row = await prisma.aiCall.findFirst();
    expect(row).toMatchObject({ outcome: "ok", inputTokens: 1000, outputTokens: 200, cacheReadTokens: 500, costMicros: costMicros("claude-opus-5-5", { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 500 }) });
  });

  it("fast tier uses the non-beta endpoint without fallbacks and lowers retries to fit", async () => {
    const { calls, sdk } = fakeSdk([reply("ok", { model: "claude-haiku-5-5" })]);
    client._setSdkClient(sdk);
    await client.runText({ tier: "fast", feature: "test", userId: null, system: "s", messages: [{ role: "user", content: "x" }], maxTokens: 100, effort: "low", deadlineAt: Date.now() + 200_000 });
    expect(calls[0].params).not.toHaveProperty("fallbacks");
    expect(calls[0].params.model).toBe("claude-haiku-5-5");
    expect(calls[0].options.maxRetries).toBe(2);
  });

  it.each([
    [{ stop_reason: "refusal", content: [] }, "REFUSAL", "refusal"],
    [{ stop_reason: "max_tokens", content: [{ type: "thinking", thinking: "" }] }, "INFRASTRUCTURE", "infrastructure"],
  ])("checks stop_reason before content: %o → %s", async (resp, kind, outcome) => {
    const u = await user();
    client._setSdkClient(fakeSdk([{ model: "claude-opus-5-5", usage: {}, ...resp }]).sdk);
    await expect(client.runText({ feature: "t", userId: u.id, system: "s", messages: [{ role: "user", content: "x" }], maxTokens: 10, effort: "low" })).rejects.toMatchObject({ kind });
    await settle();
    expect((await prisma.aiCall.findFirst()).outcome).toBe(outcome);
  });

  it("continues a pause_turn and validates structured output", async () => {
    const { calls, sdk } = fakeSdk([{ stop_reason: "pause_turn", model: "claude-opus-5-5", content: [{ type: "server_tool_use" }], usage: {} }, reply('{"a":1}')]);
    client._setSdkClient(sdk);
    const out = await client.runText({ feature: "t", userId: null, system: "s", messages: [{ role: "user", content: "x" }], maxTokens: 10, effort: "low", outputSchema: { type: "object" }, validate: (j) => j.a === 1 });
    expect(out.json).toEqual({ a: 1 });
    expect(calls).toHaveLength(2);
    expect(calls[1].params.messages.at(-1).role).toBe("assistant");
    // Phase 2: one repair call before invalid_output (P2-2).
    const bad = fakeSdk([reply("not json"), reply("still not json")]);
    client._setSdkClient(bad.sdk);
    await expect(client.runText({ feature: "t", userId: null, system: "s", messages: [], maxTokens: 10, effort: "low", outputSchema: { type: "object" } })).rejects.toMatchObject({ kind: "INVALID_OUTPUT" });
    expect(bad.calls).toHaveLength(2);
  });

  it("SDK errors become INFRASTRUCTURE", async () => {
    client._setSdkClient(fakeSdk([new Error("socket hang up")]).sdk);
    await expect(client.runText({ feature: "t", userId: null, system: "s", messages: [], maxTokens: 10, effort: "low" })).rejects.toBeInstanceOf(AiError);
  });
});

describe("budget (plan §13.7)", () => {
  it("self-registered users at $0 are blocked before any call", async () => {
    const u = await user({ aiDailyBudgetCents: 0 });
    const { calls, sdk } = fakeSdk([reply("x")]);
    client._setSdkClient(sdk);
    await expect(client.runText({ feature: "t", userId: u.id, system: "s", messages: [], maxTokens: 10, effort: "low" })).rejects.toMatchObject({ kind: "BUDGET", code: "ai_budget_reached" });
    expect(calls).toHaveLength(0);
    await settle();
    expect((await prisma.aiCall.findFirst()).outcome).toBe("budget_blocked");
  });

  it("reserves the worst case and allows one in-flight call per user", async () => {
    const u = await user();
    const worst = worstCaseMicros("claude-opus-5-5", { inputTokens: 100, maxTokens: 1000 });
    const first = await budget.reserveBudget({ userId: u.id, feature: "t", model: "claude-opus-5-5", worstCaseMicros: worst });
    expect(first.ok).toBe(true);
    expect(await budget.reserveBudget({ userId: u.id, feature: "t", model: "claude-opus-5-5", worstCaseMicros: worst })).toMatchObject({ ok: false, code: "ai_busy" });
    const tooBig = await prisma.user.create({ data: { email: "b@example.com", canonicalEmail: "b@example.com", aiDailyBudgetCents: 1 } });
    expect(await budget.reserveBudget({ userId: tooBig.id, feature: "t", model: "m", worstCaseMicros: 50_000 })).toMatchObject({ ok: false, code: "ai_budget_reached" });
  });

  it("background work stops at 80% of the global ceiling; users continue to 100%; admins are exempt", async () => {
    process.env.AI_GLOBAL_DAILY_BUDGET_CENTS = "100";
    await prisma.aiCall.create({ data: { feature: "x", model: "m", outcome: "ok", costMicros: 850_000 } }); // 85¢
    expect((await budget.checkBudget(null)).allowed).toBe(false);
    const u = await user();
    expect((await budget.checkBudget(u.id)).remainingCents).toBe(15);
    await prisma.aiCall.create({ data: { feature: "x", model: "m", outcome: "ok", costMicros: 200_000 } });
    expect((await budget.checkBudget(u.id)).allowed).toBe(false);
    const admin = await prisma.user.create({ data: { email: "ad@example.com", canonicalEmail: "ad@example.com", role: "ADMIN" } });
    expect(await budget.checkBudget(admin.id)).toMatchObject({ allowed: true, remainingCents: 2000 });
  });

  it("an invalid budget env var falls back to the default and is reported", async () => {
    process.env.AI_DAILY_BUDGET_CENTS = "-3";
    expect(budget.budgetSettings()).toMatchObject({ userCents: 200, invalid: ["AI_DAILY_BUDGET_CENTS"] });
    const u = await user({ aiDailyBudgetCents: null });
    expect((await budget.getAiUsage(u)).budgetCents).toBe(200);
  });
});

describe("mock (AHA rule 21)", () => {
  it("is deterministic with triggers, and is off in production", async () => {
    process.env.AI_MOCK = "1";
    expect(client.modelFor("strong")).toBe("mock-1");
    const ok = await client.runText({ feature: "t", userId: null, system: "s", messages: [{ role: "user", content: "hello" }], maxTokens: 10, effort: "low" });
    expect(ok.text).toMatch(/Mock answer/);
    await expect(client.runText({ feature: "t", userId: null, system: "s", messages: [{ role: "user", content: "__refuse__" }], maxTokens: 10, effort: "low" })).rejects.toMatchObject({ kind: "REFUSAL" });
    await expect(client.runText({ feature: "t", userId: null, system: "__infra__", messages: [], maxTokens: 10, effort: "low" })).rejects.toMatchObject({ kind: "INFRASTRUCTURE" });
    await expect(client.runText({ feature: "t", userId: null, system: "__garbage__", messages: [], maxTokens: 10, effort: "low", outputSchema: { type: "object" } })).rejects.toMatchObject({ kind: "INVALID_OUTPUT" });
    process.env.NODE_ENV = "production";
    expect(client.aiBackend()).toBe("none");
    expect(client.modelFor("strong")).toBe("claude-opus-5-5");
  });
});
