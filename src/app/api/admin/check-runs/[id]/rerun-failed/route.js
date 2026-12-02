import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { rerunFailedSources } from "#lib/admin/sources.js";
import { codeResponse } from "#lib/errors/platform-codes.js";

/**
 * POST -> 202 {ok, checkRunId|null, sources, skippedPaused}: checks the run's FAILED and SUSPICIOUS
 * sources again as a new MANUAL run (admin-paused sources are left out). AdminAudit. 404.
 */
export const POST = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const result = await rerunFailedSources({ runId: String(id), actorId: auth.user.id });
  if (!result.ok) return codeResponse("not_found", { message: "That check run doesn't exist. Refresh the list." });
  return Response.json(result, { status: result.checkRunId ? 202 : 200 });
}, { source: "admin" });
