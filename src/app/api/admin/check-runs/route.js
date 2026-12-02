import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { getCheckRuns } from "#lib/admin/overview.js";

export const dynamic = "force-dynamic";

/** GET ?trigger=SCHEDULED|MANUAL&limit= -> {runs}. */
export const GET = withErrorHandling(async (request) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const p = new URL(request.url).searchParams;
  return Response.json(await getCheckRuns({ trigger: ["SCHEDULED", "MANUAL"].includes(p.get("trigger")) ? p.get("trigger") : undefined, limit: p.get("limit") }), { headers: { "Cache-Control": "no-store" } });
}, { source: "admin" });
