// Admin limit policy (owner decision 2026-12-08): admins are exempt from usage limits but keep the
// burst rail; regular users keep every limit. Real test DB.
import { beforeEach, describe, expect, it } from "vitest";
import { ADMIN_BURST, limitsApply, limitsApplyFor, limitedOrBurst } from "#lib/auth/limit-policy.js";
import { _resetRateLimits } from "#lib/rate-limit.js";
import { consumeCheckNow, assertSourceRoom } from "#lib/sources/watch.js";
import { probeAllowance } from "#lib/companies/research/common.js";
import { MAX_SOURCES_PER_COMPANY } from "#lib/limits.js";
import { makeSource, makeUser, prisma, resetDb, watch } from "./support/db.js";

beforeEach(async () => {
  await resetDb();
  _resetRateLimits?.();
});

describe("limit policy", () => {
  it("applies to users and unknown callers, not to admins", async () => {
    expect(limitsApply({ role: "USER" })).toBe(true);
    expect(limitsApply(null)).toBe(true);
    expect(limitsApply({ role: "ADMIN" })).toBe(false);
    const admin = await makeUser({ role: "ADMIN" });
    const user = await makeUser();
    expect(await limitsApplyFor(prisma, admin.id)).toBe(false);
    expect(await limitsApplyFor(prisma, user.id)).toBe(true);
  });

  it("Check now: a user gets one per window, an admin can repeat it", async () => {
    const user = await makeUser();
    const admin = await makeUser({ role: "ADMIN" });
    consumeCheckNow(user);
    expect(() => consumeCheckNow(user)).toThrow();
    for (let i = 0; i < 5; i += 1) consumeCheckNow(admin);
  });

  it("the admin burst rail still stops a runaway loop", async () => {
    const admin = await makeUser({ role: "ADMIN" });
    let last;
    for (let i = 0; i <= ADMIN_BURST.maxRequests; i += 1) last = limitedOrBurst(admin, `x:${admin.id}`, { maxRequests: 1, windowMs: 60_000 });
    expect(last.allowed).toBe(false);
  });

  it("per-company page cap: enforced for users, skipped for admins", async () => {
    const { source, company } = await makeSource();
    const user = await makeUser();
    const admin = await makeUser({ role: "ADMIN" });
    for (const u of [user, admin]) {
      await watch(u, source);
      for (let i = 1; i < MAX_SOURCES_PER_COMPANY; i += 1) {
        const s = await prisma.companySource.create({ data: { companyId: company.id, platform: "LEVER", platformKey: `k${u.id}${i}`, url: `https://jobs.lever.co/k${u.id}${i}` } });
        await prisma.sourceWatch.create({ data: { userId: u.id, sourceId: s.id } });
      }
    }
    await expect(prisma.$transaction((db) => assertSourceRoom(db, { userId: user.id, companyId: company.id }))).rejects.toMatchObject({ code: "source_limit" });
    await expect(prisma.$transaction((db) => assertSourceRoom(db, { userId: admin.id, companyId: company.id }))).resolves.toBeUndefined();
  });

  it("probe quota: a user at the hourly limit gets 0, an admin still gets the per-search amount", async () => {
    const user = await makeUser();
    const admin = await makeUser({ role: "ADMIN" });
    for (const u of [user, admin]) {
      await prisma.workItem.createMany({ data: Array.from({ length: 20 }, () => ({ type: "source.probe", payload: {}, status: "DONE", requestedById: u.id })) });
    }
    expect(await probeAllowance(prisma, user.id, 5)).toBe(0);
    expect(await probeAllowance(prisma, admin.id, 5)).toBe(5);
  });
});
