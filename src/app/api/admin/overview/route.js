import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { getOverview } from "#lib/admin/overview.js";

export const dynamic = "force-dynamic";

/** GET -> {generatedAt, headline, findings, todayRun, worker, queue, aiCalls, users, logs}; each section degrades on its own. 401/403. */
export const GET = withErrorHandling(async (request) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  return Response.json(await getOverview(), { headers: { "Cache-Control": "no-store" } });
}, { source: "admin" });
