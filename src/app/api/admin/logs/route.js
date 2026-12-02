import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { getLogs } from "#lib/admin/overview.js";

export const dynamic = "force-dynamic";

/** GET ?includeResolved=1&level=WARN|ERROR|CRITICAL&source=&limit= -> {entries, resolvedCount, includeResolved}. Resolved entries are hidden by default. */
export const GET = withErrorHandling(async (request) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const p = new URL(request.url).searchParams;
  return Response.json(await getLogs({ includeResolved: ["1", "true"].includes(p.get("includeResolved") ?? ""), level: ["WARN", "ERROR", "CRITICAL"].includes(p.get("level")) ? p.get("level") : undefined, source: p.get("source")?.slice(0, 50) || undefined, limit: p.get("limit") }), { headers: { "Cache-Control": "no-store" } });
}, { source: "admin" });
