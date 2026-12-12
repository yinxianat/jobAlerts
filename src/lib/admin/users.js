/**
 * Admin user management with zero-admin protection (decision 9, Brief v1 change 14, SEC-14):
 * any demote, disable or delete that would leave no ACTIVE ADMIN is refused with
 * `last_admin`, checked inside a transaction that locks the admin rows (`FOR UPDATE`), so two
 * admins demoting each other at once can't both succeed. Every role/status change writes AdminAudit.
 */
import prisma from "../db.js";
import { revokeAllSessions } from "../auth/sessions.js";
import { revokeEmailTokens } from "../auth/tokens.js";

class LastAdmin extends Error {}

async function lockActiveAdmins(tx) {
  const rows = await tx.$queryRaw`SELECT id FROM "User" WHERE role = 'ADMIN' AND status = 'ACTIVE' FOR UPDATE`;
  return rows.map((r) => r.id);
}

function removesAdmin(target, { role, status, deleting }) {
  if (target.role !== "ADMIN" || target.status !== "ACTIVE") return false;
  return deleting || (role !== undefined && role !== "ADMIN") || (status !== undefined && status !== "ACTIVE");
}

/**
 * Change a user's role, status or AI budget.
 * @param {{targetId:string, actorId:string, role?:"USER"|"ADMIN", status?:"ACTIVE"|"DISABLED", aiDailyBudgetCents?:number|null}} input
 * @returns {Promise<{ok:true, user:object}|{ok:false, code:"not_found"|"last_admin"}>}
 */
export async function updateUserAsAdmin({ targetId, actorId, role, status, aiDailyBudgetCents }) {
  try {
    const user = await prisma.$transaction(async (tx) => {
      const admins = await lockActiveAdmins(tx);
      const target = await tx.user.findUnique({ where: { id: targetId } });
      if (!target) return null;
      if (removesAdmin(target, { role, status }) && admins.filter((id) => id !== target.id).length === 0) throw new LastAdmin();
      const data = {};
      if (role !== undefined && role !== target.role) data.role = role;
      if (status !== undefined && status !== target.status) data.status = status;
      if (aiDailyBudgetCents !== undefined && aiDailyBudgetCents !== target.aiDailyBudgetCents) data.aiDailyBudgetCents = aiDailyBudgetCents;
      // Made admin: a self-registered account's $0 starting budget gives way to the admin default, unless this
      // same request sets a budget (2026-12-10).
      if (data.role === "ADMIN" && aiDailyBudgetCents === undefined && target.selfRegistered && target.aiDailyBudgetCents === 0) data.aiDailyBudgetCents = null;
      if (Object.keys(data).length === 0) return target;
      const updated = await tx.user.update({ where: { id: targetId }, data });
      if (data.status === "DISABLED") await revokeAllSessions(targetId, { tx });
      for (const [field, action] of [["role", "user.role"], ["status", "user.status"], ["aiDailyBudgetCents", "user.budget"]]) {
        if (field in data) {
          await tx.adminAudit.create({ data: { actorId, action, targetType: "User", targetId, detailJson: { from: target[field], to: data[field] } } });
        }
      }
      return updated;
    });
    if (!user) return { ok: false, code: "not_found" };
    return { ok: true, user };
  } catch (err) {
    if (err instanceof LastAdmin) return { ok: false, code: "last_admin" };
    throw err;
  }
}

/**
 * Delete an account and its per-user data (cascades from User). Shared data is untouched;
 * the user's AI ledger rows are kept for cost accounting with the user id removed.
 * @param {{userId:string, actorId?:string|null}} input
 * @returns {Promise<{ok:true}|{ok:false, code:"not_found"|"last_admin"}>}
 */
export async function deleteUserAccount({ userId, actorId = null }) {
  try {
    const found = await prisma.$transaction(async (tx) => {
      const admins = await lockActiveAdmins(tx);
      const target = await tx.user.findUnique({ where: { id: userId } });
      if (!target) return false;
      if (removesAdmin(target, { deleting: true }) && admins.filter((id) => id !== target.id).length === 0) throw new LastAdmin();
      await tx.workItem.updateMany({ where: { requestedById: userId, status: { in: ["QUEUED", "RUNNING"] } }, data: { status: "CANCELLED", finishedAt: new Date(), dedupeKey: null } });
      await tx.aiCall.updateMany({ where: { userId }, data: { userId: null } });
      await tx.user.delete({ where: { id: userId } });
      await tx.adminAudit.create({ data: { actorId: actorId ?? userId, action: "user.delete", targetType: "User", targetId: userId, detailJson: { self: !actorId || actorId === userId } } });
      return true;
    });
    return found ? { ok: true } : { ok: false, code: "not_found" };
  } catch (err) {
    if (err instanceof LastAdmin) return { ok: false, code: "last_admin" };
    throw err;
  }
}

/**
 * Revoke a pending invite.
 * @param {{userId:string, actorId:string}} input
 * @returns {Promise<{ok:true, revoked:number}|{ok:false, code:"not_found"|"no_pending_invite"}>}
 */
export async function revokeInvite({ userId, actorId }) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, passwordHash: true } });
  if (!user) return { ok: false, code: "not_found" };
  const revoked = await revokeEmailTokens({ userId, purpose: "INVITE" });
  if (revoked === 0) return { ok: false, code: "no_pending_invite" };
  await prisma.adminAudit.create({ data: { actorId, action: "user.revoke_invite", targetType: "User", targetId: userId } });
  return { ok: true, revoked };
}

/**
 * Users for the admin list, newest first, optionally filtered by a search string.
 * @param {{q?:string, limit?:number}} [options]
 * @returns {Promise<{total:number, users:object[]}>}
 */
export async function listUsers({ q, limit = 200 } = {}) {
  const take = Math.min(Math.max(Number(limit) || 200, 1), 1000);
  const where = q ? { OR: [{ email: { contains: q, mode: "insensitive" } }, { username: { contains: q.toLowerCase() } }] } : {};
  const now = new Date();
  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where, orderBy: { createdAt: "desc" }, take,
      select: {
        id: true, email: true, username: true, displayName: true, role: true, status: true, emailVerifiedAt: true,
        selfRegistered: true, aiDailyBudgetCents: true, createdAt: true, lastLoginAt: true, lockedUntil: true, passwordHash: true,
        _count: { select: { watches: true } },
        emailTokens: { where: { purpose: "INVITE", consumedAt: null, expiresAt: { gt: now } }, select: { expiresAt: true }, take: 1 },
      },
    }),
    prisma.user.count({ where }),
  ]);
  return {
    total,
    users: users.map((u) => ({
      id: u.id, email: u.email, username: u.username, displayName: u.displayName, role: u.role, status: u.status,
      verified: u.emailVerifiedAt !== null, setUp: u.passwordHash !== null, selfRegistered: u.selfRegistered,
      aiDailyBudgetCents: u.aiDailyBudgetCents, watching: u._count.watches,
      invitePendingUntil: u.emailTokens[0]?.expiresAt?.toISOString() ?? null,
      locked: Boolean(u.lockedUntil && u.lockedUntil > now),
      joinedAt: u.createdAt.toISOString(), lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    })),
  };
}
