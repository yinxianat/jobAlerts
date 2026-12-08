/**
 * Who usage limits apply to (owner decision 2026-12-08, TEAM-BRIEF "ADMIN LIMIT POLICY").
 *
 * Admins (role ADMIN) are exempt from every **usage limit**: daily feed batches, polish rounds, the story
 * cap, research and probe quotas, the 24 h facts-recheck limit, company/source/generic-page caps, Check now
 * and retry windows. Three rails still apply to admins, because they protect the owner rather than limit them:
 *   1. the AI **spend** cap (AI_ADMIN_DAILY_BUDGET_CENTS / the per-user budget in /admin), enforced in ai/budget.js;
 *   2. a **burst** limit (ADMIN_BURST: 60 limited actions per minute) against a stolen session or a runaway loop;
 *   3. correctness rails that aren't limits: dedupe keys, one AI call in flight, the active-work cap, the
 *      per-search probe cap (it fits the research time budget), and the story fact checks.
 * Every limit site calls these helpers, so the policy lives in one place.
 */
import { checkRateLimit } from "../rate-limit.js";

/** Limited actions an admin may perform per minute, across every exempted limit. */
export const ADMIN_BURST = Object.freeze({ maxRequests: 60, windowMs: 60_000 });

/**
 * @param {{role?:string}|null|undefined} user
 * @returns {boolean} false only for admins; usage limits apply to everyone else (and to unknown callers)
 */
export function limitsApply(user) {
  return user?.role !== "ADMIN";
}

/**
 * The same decision when only an id is at hand (DB-counted limits inside a transaction).
 * @param {object} db prisma client or transaction
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
export async function limitsApplyFor(db, userId) {
  if (!userId) return true;
  const u = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  return limitsApply(u);
}

/**
 * Spend one unit of the admin burst allowance.
 * @param {string} userId
 * @returns {{allowed:boolean, retryAfter?:number}}
 */
export function adminBurst(userId) {
  return checkRateLimit(`admin-burst:${userId}`, ADMIN_BURST);
}

/**
 * An in-memory rate limit that applies to regular users; admins spend from the shared burst allowance instead.
 * @param {{id:string, role?:string}} user
 * @param {string} key the regular limit's key
 * @param {{maxRequests:number, windowMs:number}} limit
 * @returns {{allowed:boolean, retryAfter?:number}}
 */
export function limitedOrBurst(user, key, limit) {
  return limitsApply(user) ? checkRateLimit(key, limit) : adminBurst(user.id);
}
