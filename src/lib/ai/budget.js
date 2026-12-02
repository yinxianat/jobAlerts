/**
 * AI spend ceilings (plan §13.7, Brief v1 changes 32 and 35).
 *
 * - Per-user daily budget in US cents, per schedule-zone (Pacific) day: User.aiDailyBudgetCents,
 *   else AI_ADMIN_DAILY_BUDGET_CENTS (admins) or AI_DAILY_BUDGET_CENTS. Self-registered users are
 *   created with 0, so they spend nothing until an admin raises it.
 * - Global daily ceiling AI_GLOBAL_DAILY_BUDGET_CENTS. Background work (userId null) stops at 80%,
 *   users at 100%. Admins are exempt from the global ceiling up to their own budget.
 * - One in-flight call per user, and each call reserves its worst-case cost before it starts:
 *   a reservation is an AiCall row with outcome "in_flight", settled when the call ends.
 *   Reservations are serialised per user with a transaction-scoped advisory lock.
 */
import prisma from "../db.js";
import { positiveNumberFromEnv } from "../env.js";
import { startOfLocalDay, secondsUntilLocalMidnight } from "../time.js";

export const DEFAULTS = Object.freeze({ user: 200, admin: 2000, global: 3000 });
export const BACKGROUND_SHARE = 0.8;
/** A reservation older than this is treated as abandoned (process crashed mid-call). */
export const RESERVATION_STALE_MS = 15 * 60 * 1000;
const CENT_MICROS = 10_000;

/**
 * Budget settings, each with whether the env value was usable (invalid ones are diagnostics).
 * @returns {{userCents:number, adminCents:number, globalCents:number, invalid:string[]}}
 */
export function budgetSettings() {
  const user = positiveNumberFromEnv("AI_DAILY_BUDGET_CENTS", DEFAULTS.user);
  const admin = positiveNumberFromEnv("AI_ADMIN_DAILY_BUDGET_CENTS", DEFAULTS.admin);
  const global = positiveNumberFromEnv("AI_GLOBAL_DAILY_BUDGET_CENTS", DEFAULTS.global);
  const invalid = [];
  if (!user.valid) invalid.push("AI_DAILY_BUDGET_CENTS");
  if (!admin.valid) invalid.push("AI_ADMIN_DAILY_BUDGET_CENTS");
  if (!global.valid) invalid.push("AI_GLOBAL_DAILY_BUDGET_CENTS");
  return { userCents: user.value, adminCents: admin.value, globalCents: global.value, invalid };
}

/**
 * @param {{role:string, aiDailyBudgetCents:number|null}} user
 * @returns {number} cents per day
 */
export function userBudgetCents(user) {
  if (Number.isInteger(user.aiDailyBudgetCents) && user.aiDailyBudgetCents >= 0) return user.aiDailyBudgetCents;
  const s = budgetSettings();
  return user.role === "ADMIN" ? s.adminCents : s.userCents;
}

async function spentMicros(db, where) {
  const agg = await db.aiCall.aggregate({ where: { createdAt: { gte: startOfLocalDay() }, ...where }, _sum: { costMicros: true } });
  return agg?._sum?.costMicros ?? 0;
}

/**
 * Today's AI usage for a user (for /api/auth/me).
 * @param {{id:string, role:string, aiDailyBudgetCents:number|null}} user
 * @returns {Promise<{usedCents:number, budgetCents:number, remainingCents:number, resetsInSeconds:number}>}
 */
export async function getAiUsage(user) {
  const budgetCents = userBudgetCents(user);
  const usedCents = Math.ceil((await spentMicros(prisma, { userId: user.id })) / CENT_MICROS);
  return { usedCents, budgetCents, remainingCents: Math.max(0, budgetCents - usedCents), resetsInSeconds: secondsUntilLocalMidnight() };
}

/**
 * Can this user (or background work, userId null) start a call costing up to `costMicros`?
 * Read-only; `reserveBudget` is the enforcing version.
 * @param {string|null} userId
 * @param {{costMicros?:number, db?:object}} [options]
 * @returns {Promise<{allowed:boolean, remainingCents:number, retryAfter?:number}>}
 */
export async function checkBudget(userId, { costMicros = 0, db = prisma } = {}) {
  const settings = budgetSettings();
  const globalMicros = settings.globalCents * CENT_MICROS;
  const globalSpent = await spentMicros(db, {});
  const retryAfter = secondsUntilLocalMidnight();

  if (!userId) {
    const remaining = globalMicros * BACKGROUND_SHARE - globalSpent;
    return remaining >= costMicros && remaining > 0
      ? { allowed: true, remainingCents: Math.floor(remaining / CENT_MICROS) }
      : { allowed: false, remainingCents: 0, retryAfter };
  }
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true, aiDailyBudgetCents: true } });
  if (!user) return { allowed: false, remainingCents: 0, retryAfter };
  const own = userBudgetCents(user) * CENT_MICROS - (await spentMicros(db, { userId }));
  const remaining = user.role === "ADMIN" ? own : Math.min(own, globalMicros - globalSpent);
  return remaining >= costMicros && remaining > 0
    ? { allowed: true, remainingCents: Math.floor(remaining / CENT_MICROS) }
    : { allowed: false, remainingCents: Math.max(0, Math.floor(remaining / CENT_MICROS)), retryAfter };
}

/**
 * Reserve a call: enforce one in-flight call per user, then the budget, then write an
 * "in_flight" AiCall row holding the worst-case cost.
 * @param {{userId:string|null, feature:string, model:string, worstCaseMicros:number}} input
 * @returns {Promise<{ok:true, reservationId:string}|{ok:false, code:"ai_budget_reached"|"ai_busy", retryAfter?:number}>}
 */
export async function reserveBudget({ userId, feature, model, worstCaseMicros }) {
  return prisma.$transaction(async (tx) => {
    const lockKey = userId ?? "__background__";
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai:${lockKey}`}))`;
    if (userId) {
      const busy = await tx.aiCall.findFirst({
        where: { userId, outcome: "in_flight", createdAt: { gt: new Date(Date.now() - RESERVATION_STALE_MS) } },
        select: { id: true },
      });
      if (busy) return { ok: false, code: "ai_busy", retryAfter: 5 };
    }
    const budget = await checkBudget(userId, { costMicros: worstCaseMicros, db: tx });
    if (!budget.allowed) return { ok: false, code: "ai_budget_reached", retryAfter: budget.retryAfter };
    const row = await tx.aiCall.create({ data: { userId, feature, model, outcome: "in_flight", costMicros: worstCaseMicros }, select: { id: true } });
    return { ok: true, reservationId: row.id };
  });
}

/**
 * Replace a reservation with the real outcome and cost. Fire-and-forget by callers.
 * @param {string} reservationId
 * @param {{outcome:string, model?:string, costMicros:number, latencyMs?:number, detail?:string, inputTokens?:number, outputTokens?:number, cacheReadTokens?:number, cacheWriteTokens?:number, webSearches?:number}} result
 * @returns {Promise<void>}
 */
export async function settleReservation(reservationId, result) {
  await prisma.aiCall.update({ where: { id: reservationId }, data: result });
}

/**
 * Record a call that was blocked before it started (for the AI calls tab).
 * @param {{userId:string|null, feature:string, model:string, detail:string}} input
 * @returns {Promise<void>}
 */
export async function recordBlocked({ userId, feature, model, detail }) {
  await prisma.aiCall.create({ data: { userId, feature, model, outcome: "budget_blocked", costMicros: 0, detail } });
}
