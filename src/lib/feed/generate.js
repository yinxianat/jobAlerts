/**
 * The `feed.generate` work (DQ-2): one AI batch for one user and day, or the library fallback.
 *
 * - Runs only for a FeedDay in status "generating" (created by an explicit POST from the owner).
 * - Prompt inputs come from `gatherPromptInputs`: validated preferences, the last 20 feedback items, story
 *   **tag counts** (the Story query selects `tags` only) and the last 60 question texts.
 * - The reply is schema-validated by runText (one repair), then `processOutput` enforces the requested
 *   count and kinds, drops unknown tags, applies every cap and drops repeats (textHash). Never padded with
 *   another AI call.
 * - Budget $0 / budget reached → library ("fallback"); any other AI failure → library + "failed".
 * - Never throws for an AI problem and never logs prompt or output text.
 */
import prisma from "../db.js";
import { runText } from "../ai/client.js";
import { AiError } from "../ai/errors.js";
import feedSchema from "../ai/schemas/feed-questions.js";
import { buildFeedPrompt, splitKinds } from "../ai/prompts/feed.js";
import { STORY_TAG_BY_KEY, STORY_TAG_KEYS, isStoryTag } from "../catalog/stories.js";
import { FEED_LIMITS, isFeedLevel } from "../catalog/feed.js";
import { AI_ATTEMPT_MS } from "../timeouts.js";
import { logger } from "../logger.js";
import { questionHash } from "./library.js";
import { FEED_AI_FEATURE, FEED_MAX_TOKENS, generationMode, insertBatch, insertLibraryBatch, seenHashes } from "./store.js";

/** Wait between tries when another AI call of this user is in flight. */
export const BUSY_WAIT_MS = 10_000;

const capStr = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) : t;
};

/**
 * The prompt inputs for a user, from the DB. Story rows are read with `select: {tags: true}` only.
 * @param {string} userId
 * @param {object} prefs FeedPreference row
 * @param {{count:number}} options
 * @returns {Promise<object>} the `buildFeedPrompt` input
 */
export async function gatherPromptInputs(userId, prefs, { count }) {
  const [feedbackRows, storyRows, recentRows] = await Promise.all([
    prisma.feedFeedback.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      take: FEED_LIMITS.feedbackInPrompt,
      select: { relevance: true, reasons: true, comment: true, question: { select: { kind: true, tags: true, text: true } } },
    }),
    prisma.story.findMany({ where: { userId }, select: { tags: true } }), // tag counts only (DQ-6)
    prisma.feedQuestion.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: FEED_LIMITS.recentQuestionsInPrompt, select: { text: true } }),
  ]);
  const coverage = Object.fromEntries(STORY_TAG_KEYS.map((k) => [k, 0]));
  for (const s of storyRows) for (const t of s.tags) if (t in coverage) coverage[t] += 1;
  return {
    preferences: {
      kinds: prefs.kinds, themes: prefs.themes.filter(isStoryTag), techStack: prefs.techStack, level: isFeedLevel(prefs.level) ? prefs.level : null,
      industries: prefs.industries, roles: prefs.roles, guidance: prefs.guidance ?? null,
    },
    feedback: feedbackRows.map((f) => ({ kind: f.question.kind, tags: f.question.tags, question: f.question.text, relevance: f.relevance, reasons: f.reasons, comment: f.comment })),
    coverage,
    recentQuestions: recentRows.map((r) => r.text),
    request: splitKinds(count, prefs.kinds),
  };
}

/**
 * Enforce the request and every cap on validated model output (DQ-2, DQ-6). Pure.
 * @param {{questions:object[]}} json feed-questions value
 * @param {{count:number, kinds:string[], level:string|null, seen:Set<string>}} options `seen` = the user's text hashes
 * @returns {object[]} rows ready for insertBatch (source "ai")
 */
export function processOutput(json, { count, kinds, level, seen }) {
  const out = [];
  const batchSeen = new Set();
  for (const q of Array.isArray(json?.questions) ? json.questions : []) {
    if (out.length >= count) break;
    if (!kinds.includes(q?.kind)) continue; // a kind the user didn't ask for is dropped, never stored
    const text = capStr(q.text, FEED_LIMITS.questionMax);
    if (text.length < 10) continue;
    const textHash = questionHash(text);
    if (seen.has(textHash) || batchSeen.has(textHash)) continue; // no repeats, never padded
    batchSeen.add(textHash);
    const tags = [...new Set((q.tags ?? []).filter((t) => isStoryTag(t) && STORY_TAG_BY_KEY[t].group === q.kind))].slice(0, FEED_LIMITS.tagsPerQuestion);
    out.push({
      source: "ai",
      kind: q.kind,
      text,
      textHash,
      tags,
      level: isFeedLevel(q.level) ? q.level : level,
      whyAsked: capStr(q.whyAsked, FEED_LIMITS.whyMax) || null,
      steps: (q.steps ?? []).map((s) => capStr(s, FEED_LIMITS.stepMax)).filter(Boolean).slice(0, FEED_LIMITS.stepsMax),
      exampleAnswer: String(q.exampleAnswer ?? "").trim().slice(0, FEED_LIMITS.exampleMax) || null,
      followUps: (q.followUps ?? []).map((s) => capStr(s, FEED_LIMITS.followUpMax)).filter(Boolean).slice(0, FEED_LIMITS.followUpsMax),
    });
  }
  return out;
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      resolve();
    }, { once: true });
  });
}

async function callModel(userId, prompt, { signal, deadlineAt }) {
  for (;;) {
    try {
      return await runText({
        tier: "strong", feature: FEED_AI_FEATURE, userId, system: prompt.system, messages: prompt.messages,
        maxTokens: FEED_MAX_TOKENS, effort: "low", outputSchema: feedSchema, signal,
        deadlineAt: Math.min(deadlineAt - 5000, Date.now() + AI_ATTEMPT_MS.strong),
      });
    } catch (err) {
      // Another AI call of this user is in flight: wait while there's time left, then give up to the library.
      if (err instanceof AiError && err.code === "ai_busy" && deadlineAt - Date.now() > BUSY_WAIT_MS + 60_000 && !signal?.aborted) {
        await sleep(BUSY_WAIT_MS, signal);
        continue;
      }
      throw err;
    }
  }
}

async function finish(userId, date, batch, { status, rows, prefs, libraryCount }) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`feed:${userId}`}))`;
    const day = await tx.feedDay.findUnique({ where: { userId_localDate: { userId, localDate: date } } });
    if (!day || day.status !== "generating") return { inserted: 0, status: day?.status ?? null, skipped: true };
    let inserted = rows ? await insertBatch(tx, { userId, date, batch, questions: rows }) : 0;
    let final = status;
    if (!inserted) {
      inserted = await insertLibraryBatch(tx, { userId, date, batch, prefs, count: libraryCount });
      if (status === "ready") final = "fallback";
    }
    await tx.feedDay.update({ where: { userId_localDate: { userId, localDate: date } }, data: { status: final } });
    return { inserted, status: final, skipped: false };
  });
}

/**
 * Run one `feed.generate` item.
 * @param {{userId:string, localDate:string, batch:number}} payload
 * @param {{signal?:AbortSignal, deadlineAt?:number}} [ctx]
 * @returns {Promise<{status:string|null, inserted:number, source:"ai"|"library"|null, skipped?:boolean}>} counts only, no text
 */
export async function runFeedGeneration({ userId, localDate: date, batch }, { signal, deadlineAt } = {}) {
  const day = await prisma.feedDay.findUnique({ where: { userId_localDate: { userId, localDate: date } } });
  if (!day || day.status !== "generating") return { status: day?.status ?? null, inserted: 0, source: null, skipped: true };
  const [user, prefs] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, aiDailyBudgetCents: true } }),
    prisma.feedPreference.findUnique({ where: { userId } }),
  ]);
  const count = prefs?.perDay ?? FEED_LIMITS.perDayDefault;
  const mode = user ? await generationMode(user, prefs) : { mode: "library", reason: "no_user" };
  if (mode.mode === "library") {
    const r = await finish(userId, date, batch, { status: "fallback", rows: null, prefs, libraryCount: count });
    return { ...r, source: "library" };
  }
  const deadline = Number.isFinite(deadlineAt) ? deadlineAt : Date.now() + 120_000;
  let rows = null;
  let status = "ready";
  try {
    const input = await gatherPromptInputs(userId, prefs, { count });
    const prompt = buildFeedPrompt(input);
    const res = await callModel(userId, prompt, { signal, deadlineAt: deadline });
    rows = processOutput(res.json, { count, kinds: prefs.kinds, level: prefs.level ?? null, seen: await seenHashes(userId) });
  } catch (err) {
    const budget = err instanceof AiError && err.code === "ai_budget_reached";
    status = budget ? "fallback" : "failed";
    // Fixed message; kind and code only (no prompt, output or comment text).
    if (!budget) logger.warn("feed", "Feed generation fell back to the library", { kind: err?.kind ?? err?.name, code: err?.code });
  }
  const r = await finish(userId, date, batch, { status, rows, prefs, libraryCount: count });
  return { ...r, source: status === "ready" && rows?.length ? "ai" : "library" };
}
