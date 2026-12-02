import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { getWork } from "#lib/admin/overview.js";

export const dynamic = "force-dynamic";

/** GET ?status=&type=&limit= -> {counts:[{status,type,count}], oldestQueuedAgeMs, items}. */
export const GET = withErrorHandling(async (request) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const p = new URL(request.url).searchParams;
  return Response.json(await getWork({ status: ["QUEUED", "RUNNING", "DONE", "FAILED", "CANCELLED"].includes(p.get("status")) ? p.get("status") : undefined, type: /^[a-z.]{1,40}$/.test(p.get("type") ?? "") ? p.get("type") : undefined, limit: p.get("limit") }), { headers: { "Cache-Control": "no-store" } });
}, { source: "admin" });
