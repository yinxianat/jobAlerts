/**
 * The diff engine for an OK check (plan §10.3, Brief v1 changes 26 and 27, ENG-7/ENG-8).
 * One query loads the source's postings, the diff is computed in memory, and the writes go
 * out in chunks of 500 inside one `$transaction(fn, {maxWait: 5000, timeout: 30000})`:
 * - new → insert (firstSeenAt = lastSeenAt = now); a reappearing posting has closedAt cleared
 * - existing → lastSeenAt = now; fields updated only when contentHash changed (an edit is not "new")
 * - only when `complete`: close postings `WHERE sourceId = S AND closedAt IS NULL AND
 *   lastSeenAt < :checkStartedAt AND externalId NOT IN result` (an overlapping check's newer
 *   rows are never closed)
 * - the source becomes OK; lastJobCount/lastOkAt change only on a complete result
 */
import { createHash, randomUUID } from "node:crypto";
import prisma from "../db.js";
import { deriveRoleFamily } from "../catalog/role-families.js";
import { deriveSeniority } from "../catalog/seniority.js";
import { RUN_TX } from "../timeouts.js";

export const CHUNK = 500;
export const DIFF_TX_OPTIONS = RUN_TX;

/**
 * sha1(title + location + description), the edit detector (plan §6).
 * @param {{title:string, locationText?:string|null, descriptionText?:string|null}} job
 * @returns {string}
 */
export function contentHash(job) {
  return createHash("sha1").update(`${job.title ?? ""}\n${job.locationText ?? ""}\n${job.descriptionText ?? ""}`).digest("hex");
}

/** @returns {string} a new row id (cuid-compatible length, collision-free) */
export function newId() {
  return `c${randomUUID().replace(/-/g, "")}`;
}

function chunks(list, size = CHUNK) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function rowFor(job) {
  return {
    title: job.title,
    department: job.department ?? null,
    locationText: job.locationText ?? null,
    locations: job.locations ?? null,
    workplace: job.workplace ?? "UNKNOWN",
    url: job.url,
    descriptionText: job.descriptionText ?? null,
    contentHash: contentHash(job),
    salaryMin: job.salaryMin ?? null,
    salaryMax: job.salaryMax ?? null,
    salaryPeriod: job.salaryPeriod ?? null,
    seniority: deriveSeniority(job.title),
    roleFamily: deriveRoleFamily(job.title),
    postedAt: job.postedAt ?? null,
  };
}

/**
 * Plan the writes for one OK result. Pure.
 * @param {{id:string, externalId:string, contentHash:string, closedAt:Date|null}[]} existing
 * @param {object[]} jobs NormalizedJob[]
 * @returns {{inserts:object[], updates:object[], touches:string[], reopened:string[]}}
 *   `updates` carry `id` plus every field; `reopened` ⊆ updates' ids
 */
export function planDiff(existing, jobs) {
  const byExternal = new Map(existing.map((p) => [p.externalId, p]));
  const inserts = [];
  const updates = [];
  const touches = [];
  const reopened = [];
  const seen = new Set();
  for (const job of jobs) {
    if (seen.has(job.externalId)) continue;
    seen.add(job.externalId);
    const row = rowFor(job);
    const prior = byExternal.get(job.externalId);
    if (!prior) inserts.push({ id: newId(), externalId: job.externalId, ...row });
    else if (prior.closedAt || prior.contentHash !== row.contentHash) {
      updates.push({ id: prior.id, ...row });
      if (prior.closedAt) reopened.push(prior.id);
    } else touches.push(prior.id);
  }
  return { inserts, updates, touches, reopened };
}

/**
 * Apply an OK result for a source.
 * @param {{source:{id:string, status:string}, jobs:object[], complete:boolean, checkStartedAt:Date,
 *   closeReason?:"COMPANY"|"ADMIN_ACCEPTED_DROP", db?:object,
 *   onDiff?:(tx:object, ids:{newIds:string[], changedIds:string[]})=>Promise<void>}} input
 *   `onDiff` runs inside the write transaction, after the postings are written (R2-7): work it
 *   enqueues with `tx` commits atomically with them, so a crash can't lose the matching.
 * @returns {Promise<{newIds:string[], changedIds:string[], reopenedIds:string[], closedIds:string[]}>}
 */
export async function applyOkResult({ source, jobs, complete, checkStartedAt, closeReason = "COMPANY", db = prisma, onDiff }) {
  const existing = await db.jobPosting.findMany({ where: { sourceId: source.id }, select: { id: true, externalId: true, contentHash: true, closedAt: true } });
  const plan = planDiff(existing, jobs);
  const externalIds = jobs.map((j) => j.externalId);

  const closedIds = await db.$transaction(async (tx) => {
    const now = new Date();
    for (const part of chunks(plan.inserts)) {
      await tx.jobPosting.createMany({
        data: part.map((r) => ({ ...r, sourceId: source.id, locations: r.locations ?? undefined, firstSeenAt: now, lastSeenAt: now })),
        skipDuplicates: true,
      });
    }
    for (const part of chunks(plan.touches)) {
      await tx.jobPosting.updateMany({ where: { id: { in: part } }, data: { lastSeenAt: now } });
    }
    for (const part of chunks(plan.updates)) {
      const data = JSON.stringify(part.map((r) => ({ ...r, postedAt: r.postedAt ? new Date(r.postedAt).toISOString() : null })));
      await tx.$executeRaw`
        UPDATE "JobPosting" AS p SET
          "title" = d."title", "department" = d."department", "locationText" = d."locationText", "locations" = d."locations",
          "workplace" = d."workplace"::"Workplace", "url" = d."url", "descriptionText" = d."descriptionText", "contentHash" = d."contentHash",
          "salaryMin" = d."salaryMin", "salaryMax" = d."salaryMax", "salaryPeriod" = d."salaryPeriod",
          "seniority" = d."seniority"::"Seniority", "roleFamily" = d."roleFamily", "postedAt" = d."postedAt",
          "lastSeenAt" = ${now}, "closedAt" = NULL, "closedReason" = NULL
        FROM jsonb_to_recordset(${data}::jsonb) AS d(
          "id" text, "title" text, "department" text, "locationText" text, "locations" jsonb, "workplace" text, "url" text,
          "descriptionText" text, "contentHash" text, "salaryMin" int, "salaryMax" int, "salaryPeriod" text,
          "seniority" text, "roleFamily" text, "postedAt" timestamp(3))
        WHERE p."id" = d."id" AND p."sourceId" = ${source.id}`;
    }
    let closed = [];
    if (complete) {
      closed = await tx.$queryRaw`
        UPDATE "JobPosting" SET "closedAt" = ${now}, "closedReason" = ${closeReason}::"ClosedReason"
        WHERE "sourceId" = ${source.id} AND "closedAt" IS NULL AND "lastSeenAt" < ${checkStartedAt}
          AND NOT ("externalId" = ANY(${externalIds}::text[]))
        RETURNING "id"`;
    }
    await tx.companySource.update({
      where: { id: source.id },
      data: {
        status: "OK",
        ...(source.status !== "OK" ? { statusSince: now } : {}),
        lastCheckedAt: now,
        consecutiveFailures: 0,
        lastFailureDate: null,
        sameDropStreak: 0,
        lastErrorCode: null,
        lastErrorDetail: null,
        verifiedAt: now,
        ...(complete ? { lastOkAt: now, lastJobCount: jobs.length } : {}),
      },
    });
    if (onDiff) await onDiff(tx, { newIds: plan.inserts.map((r) => r.id), changedIds: plan.updates.map((r) => r.id) });
    return closed.map((r) => r.id);
  }, DIFF_TX_OPTIONS);

  return {
    newIds: plan.inserts.map((r) => r.id),
    changedIds: plan.updates.map((r) => r.id),
    reopenedIds: plan.reopened,
    closedIds,
  };
}

/**
 * Close a source's open postings because nobody checks it any more (Brief v1 change 7). These
 * are shown as "No longer checked", never as "Closed by company".
 * @param {string} sourceId
 * @param {{db?:object}} [options]
 * @returns {Promise<number>} postings closed
 */
export async function closeForInactiveSource(sourceId, { db = prisma } = {}) {
  const { count } = await db.jobPosting.updateMany({ where: { sourceId, closedAt: null }, data: { closedAt: new Date(), closedReason: "SOURCE_INACTIVE" } });
  return count;
}
