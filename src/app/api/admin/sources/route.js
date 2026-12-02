import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { getSources } from "#lib/admin/overview.js";

export const dynamic = "force-dynamic";

/**
 * GET ?status=&platform=&q= -> {sources:[{…, adminHint, lastErrorDetail (redacted), httpStatus, lastRunId, watchers, activeWatchers, lastChecks:[5]}]}.
 * `q` searches the company name (R2-13). Pause: PATCH /api/admin/sources/:id.
 */
export const GET = withErrorHandling(async (request) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const p = new URL(request.url).searchParams;
  const q = (p.get("q") ?? "").trim().slice(0, 100) || undefined;
  return Response.json(await getSources({ q, status: /^[A-Z_]{2,30}$/.test(p.get("status") ?? "") ? p.get("status") : undefined, platform: /^[A-Z_]{2,30}$/.test(p.get("platform") ?? "") ? p.get("platform") : undefined }), { headers: { "Cache-Control": "no-store" } });
}, { source: "admin" });
