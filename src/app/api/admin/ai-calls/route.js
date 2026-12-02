import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { getAiCalls } from "#lib/admin/overview.js";

export const dynamic = "force-dynamic";

/** GET ?limit= -> {backend, models, today:{spentCents, globalCeilingCents}, last24h, topUsers, recent}. */
export const GET = withErrorHandling(async (request) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const p = new URL(request.url).searchParams;
  return Response.json(await getAiCalls({ limit: p.get("limit") }), { headers: { "Cache-Control": "no-store" } });
}, { source: "admin" });
