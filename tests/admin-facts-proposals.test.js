// GET /api/admin/facts-proposals (orchestrator, phase 2): lists companies whose research is waiting for an
// admin (V1-18); non-admins are refused. Real test DB; only the session guard is stubbed.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/auth/guards.js", async () => {
  const { default: prisma } = await import("#lib/db.js");
  return {
    requireAdmin: async (request) => {
      const id = request.headers.get("x-test-user");
      const user = id ? await prisma.user.findUnique({ where: { id } }) : null;
      if (!user) return { response: Response.json({ error: "unauthenticated" }, { status: 401 }) };
      if (user.role !== "ADMIN") return { response: Response.json({ error: "forbidden" }, { status: 403 }) };
      return { user, session: { id: "s", scope: "full" } };
    },
  };
});

import * as route from "@/app/api/admin/facts-proposals/route.js";
import { makeSource, makeUser, prisma, resetDb } from "./support/db.js";

const get = async (user) => {
  const res = await route.GET(new Request("http://localhost/api/admin/facts-proposals", { headers: user ? { "x-test-user": user.id } : {} }));
  return { status: res.status, body: await res.json() };
};

beforeEach(async () => {
  await resetDb();
});

describe("GET /api/admin/facts-proposals", () => {
  it("401 without a session and 403 for a non-admin", async () => {
    expect((await get(null)).status).toBe(401);
    expect((await get(await makeUser())).status).toBe(403);
  });

  it("lists only companies with a pending proposal", async () => {
    const admin = await makeUser({ role: "ADMIN" });
    const { company } = await makeSource({ name: "Acme" });
    await makeSource({ name: "Other" });
    const proposal = { createdAt: new Date().toISOString(), fields: [{ field: "pension", from: "NONE", to: "DEFINED_BENEFIT" }] };
    await prisma.company.update({ where: { id: company.id }, data: { factsProposalJson: proposal, factsResearchedAt: new Date() } });
    const r = await get(admin);
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toMatchObject({ companyId: company.id, companyName: "Acme", proposal });
  });
});
