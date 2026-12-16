/**
 * Skill Mall v1 (owner request 2026-12-16, TEAM-BRIEF "SKILL MALL v1"). Cards are the Story Bank theme tags
 * (catalog/skill-cards.js); a story belongs to a card by its tag, so progress is computed from the user's stories
 * (no separate store, no fake signals). "My cart" holds the cards the user is building now (≤ 8, admins exempt).
 * Samples: one AI sample answer per card, made from the user's own stories; facts the stories don't support are
 * blanked (___), never shown as true. Owner-scoped throughout; another user's data is never read.
 */
import prisma from "../db.js";
import { FeatureError } from "../catalog/error-codes.js";
import { SKILL_CARDS, SKILL_CARD_BY_KEY, SKILL_CART_MAX, cardLevel, isSkillCard } from "../catalog/skill-cards.js";
import { runText } from "../ai/client.js";
import { limitsApply } from "../auth/limit-policy.js";
import { secondsUntilLocalMidnight, startOfLocalDay } from "../time.js";
import { SAMPLE_INPUT, buildSamplePrompt, skillSampleSchema } from "../ai/prompts/skill-sample.js";
import { extractNewClaims } from "../stories/claims.js";
import { aiFailure, assertStoryAi } from "../stories/polish.js";
import { BLANK } from "../stories/polish-shared.js";

/** AiCall feature for samples, and samples per user per day (admins exempt). */
export const SAMPLE_AI_FEATURE = "mall.sample";
export const SAMPLE_DAILY_LIMIT = 20;
const SAMPLE_DEADLINE_MS = 50_000;

const NO_CARD = "This card doesn't exist.";
const PROGRESS_SELECT = { id: true, title: true, tags: true, status: true, finalText: true, situation: true, action: true, result: true, updatedAt: true };

function assertCard(key) {
  if (!isSkillCard(key)) throw new FeatureError(404, "not_found", NO_CARD);
  return SKILL_CARD_BY_KEY[key];
}

/**
 * GET /api/mall → every card's progress and the cart.
 * @param {string} userId
 * @returns {Promise<{progress:Record<string, {stories:number, level:number}>, cart:string[], collected:number, total:number}>}
 */
export async function mallOverview(userId) {
  const [stories, cart] = await Promise.all([
    prisma.story.findMany({ where: { userId }, select: PROGRESS_SELECT }),
    prisma.skillCartItem.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { cardKey: true } }),
  ]);
  const progress = {};
  for (const c of SKILL_CARDS) {
    const mine = stories.filter((s) => s.tags.includes(c.key));
    progress[c.key] = { stories: mine.length, level: cardLevel(mine) };
  }
  return {
    progress,
    cart: cart.map((i) => i.cardKey).filter(isSkillCard),
    collected: Object.values(progress).filter((p) => p.level > 0).length,
    total: SKILL_CARDS.length,
  };
}

function sampleView(row, storyTitles) {
  if (!row) return null;
  return {
    question: row.question,
    angle: row.angle,
    text: row.text,
    generic: row.generic,
    followUps: Array.isArray(row.followUps) ? row.followUps : [],
    basedOn: row.basedOn.filter((id) => storyTitles.has(id)).map((id) => ({ id, title: storyTitles.get(id) })),
    createdAt: row.createdAt,
  };
}

/**
 * GET /api/mall/cards/:key → the user's stories for the card, whether it's in the cart, and the saved sample.
 * @param {string} userId
 * @param {string} key
 */
export async function cardDetail(userId, key) {
  assertCard(key);
  const [stories, inCart, sample] = await Promise.all([
    prisma.story.findMany({ where: { userId }, select: PROGRESS_SELECT, orderBy: { updatedAt: "desc" } }),
    prisma.skillCartItem.count({ where: { userId, cardKey: key } }),
    prisma.skillSample.findUnique({ where: { userId_cardKey: { userId, cardKey: key } } }),
  ]);
  const titles = new Map(stories.map((s) => [s.id, s.title]));
  const mine = stories.filter((s) => s.tags.includes(key));
  return {
    stories: mine.map((s) => ({ id: s.id, title: s.title, status: s.status, level: cardLevel([s]), updatedAt: s.updatedAt })),
    level: cardLevel(mine),
    inCart: inCart > 0,
    totalStories: stories.length,
    sample: sampleView(sample, titles),
  };
}

/**
 * PUT /api/mall/cart/:key. Idempotent. ≤ SKILL_CART_MAX cards (admins exempt), checked under a per-user lock.
 * @param {{id:string, role:string}} user
 * @param {string} key
 * @returns {Promise<{cart:string[]}>}
 */
export async function addToCart(user, key) {
  assertCard(key);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`skillcart:${user.id}`}))`;
    const has = await tx.skillCartItem.count({ where: { userId: user.id, cardKey: key } });
    if (has) return;
    if (limitsApply(user) && (await tx.skillCartItem.count({ where: { userId: user.id } })) >= SKILL_CART_MAX) {
      throw new FeatureError(409, "cart_full");
    }
    await tx.skillCartItem.create({ data: { userId: user.id, cardKey: key } });
  });
  return cartOf(user.id);
}

/** DELETE /api/mall/cart/:key. Idempotent. */
export async function removeFromCart(userId, key) {
  assertCard(key);
  await prisma.skillCartItem.deleteMany({ where: { userId, cardKey: key } });
  return cartOf(userId);
}

async function cartOf(userId) {
  const rows = await prisma.skillCartItem.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { cardKey: true } });
  return { cart: rows.map((r) => r.cardKey) };
}

/** @returns {Promise<number>} samples made today (schedule-zone day); budget-blocked calls don't count */
export async function samplesToday(userId) {
  return prisma.aiCall.count({ where: { userId, feature: SAMPLE_AI_FEATURE, createdAt: { gte: startOfLocalDay() }, outcome: { not: "budget_blocked" } } });
}

/**
 * The stories that go into a sample prompt: the card's own first, then the most recently changed, ≤ 10, each cut
 * to 1,500 characters (the final version if saved, else the user's words, plus STAR action and result).
 * @param {Array<object>} stories full Story rows, newest first
 * @param {string} key
 */
export function pickSampleStories(stories, key) {
  const ordered = [...stories.filter((s) => s.tags.includes(key)), ...stories.filter((s) => !s.tags.includes(key))];
  return ordered
    .map((s) => ({ id: s.id, title: s.title, text: [s.finalText || s.originalText, s.action && `Action: ${s.action}`, s.result && `Result: ${s.result}`].filter(Boolean).join("\n").slice(0, SAMPLE_INPUT.storyChars) }))
    .filter((s) => s.text.trim())
    .slice(0, SAMPLE_INPUT.stories);
}

/** Replace every claim the stories don't support with a blank. */
function blankUnsupported(text, corpus) {
  let out = text;
  for (const c of extractNewClaims(text, corpus)) out = out.split(c.text).join(BLANK);
  return out;
}

/**
 * POST /api/mall/cards/:key/sample → a new AI sample answer from the user's stories (replaces the saved one).
 * @param {{id:string, role:string, aiDailyBudgetCents:number|null}} user
 * @param {string} key
 * @param {{signal?:AbortSignal}} [options]
 * @throws {FeatureError} 404; 403/503 story AI errors; 429 sample_daily_limit / ai_budget_reached / ai_busy; AI failures
 */
export async function makeSample(user, key, { signal } = {}) {
  const card = assertCard(key);
  assertStoryAi(user);
  if (limitsApply(user) && (await samplesToday(user.id)) >= SAMPLE_DAILY_LIMIT) {
    throw new FeatureError(429, "sample_daily_limit", undefined, { retryAfter: secondsUntilLocalMidnight() });
  }
  const rows = await prisma.story.findMany({ where: { userId: user.id }, orderBy: { updatedAt: "desc" }, take: 300 });
  const stories = pickSampleStories(rows, key);
  let out;
  try {
    const res = await runText({
      tier: "strong", feature: SAMPLE_AI_FEATURE, userId: user.id, ...buildSamplePrompt({ card, stories }), maxTokens: 2500, effort: "medium",
      outputSchema: skillSampleSchema, deadlineAt: Date.now() + SAMPLE_DEADLINE_MS, signal,
    });
    out = res.json;
  } catch (err) {
    throw aiFailure(err);
  }

  // The truthfulness rule: only facts from the stories (and the card's own text) may appear as facts.
  const corpus = [...stories.map((s) => `${s.title}\n${s.text}`), card.label, card.means];
  const generic = stories.length === 0;
  const data = {
    question: card.questions.includes(out.question) ? out.question : out.question || card.questions[0],
    angle: generic ? out.angle : blankUnsupported(out.angle, corpus),
    text: blankUnsupported(out.text, corpus),
    basedOn: generic ? [] : out.basedOn.map((n) => stories[n - 1]?.id).filter(Boolean),
    followUps: out.followUps,
    generic,
  };
  await prisma.skillSample.upsert({
    where: { userId_cardKey: { userId: user.id, cardKey: key } },
    create: { userId: user.id, cardKey: key, ...data },
    update: { ...data, createdAt: new Date() },
  });
  const titles = new Map(rows.map((s) => [s.id, s.title]));
  return { sample: sampleView({ ...data, createdAt: new Date() }, titles) };
}
