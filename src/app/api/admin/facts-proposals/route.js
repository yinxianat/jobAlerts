import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import prisma from "#lib/db.js";

export const dynamic = "force-dynamic";

/**
 * GET → {items:[{companyId, companyName, proposal, researchedAt}]}: companies whose research found a different
 * value for a fact already known (V1-18); an admin applies or dismisses each via /api/admin/companies/:id/facts.
 * 401 / 403 for non-admins. Newest research first, at most 100.
 */
export const GET = withErrorHandling(async (request) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const rows = await prisma.$queryRaw`
    SELECT "id", "name", "factsProposalJson", "factsResearchedAt" FROM "Company"
    WHERE "factsProposalJson" IS NOT NULL AND "factsProposalJson" <> 'null'::jsonb
    ORDER BY "factsResearchedAt" DESC NULLS LAST LIMIT 100`;
  const items = rows.map((c) => ({ companyId: c.id, companyName: c.name, proposal: c.factsProposalJson, researchedAt: c.factsResearchedAt }));
  return Response.json({ items }, { headers: { "Cache-Control": "no-store" } });
}, { source: "admin" });
