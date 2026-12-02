import { withErrorHandling } from "#lib/http.js";
import { requireUser } from "#lib/auth/guards.js";
import { getForUser } from "#lib/jobs/queue.js";
import { codeResponse } from "#lib/errors/platform-codes.js";

export const dynamic = "force-dynamic";

/**
 * GET -> {status:"QUEUED"|"RUNNING"|"DONE"|"FAILED"|"CANCELLED", type, progress?, result?, error?:{code,message}}.
 * The status is the raw enum, uppercase like every other status in the API (R2-1, QA-9).
 * Owner-scoped: the requester, or an admin; anyone else gets 404 (decision 15). Poll every 2 s.
 */
export const GET = withErrorHandling(async (request, { params }) => {
  const auth = await requireUser(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const item = await getForUser(String(id), auth.user.id, auth.user.role === "ADMIN");
  if (!item) return codeResponse("not_found", { message: "We couldn't find that task. It may have finished long ago. Start it again." });
  const body = { status: item.status, type: item.type };
  if (item.progressJson && item.status === "RUNNING") body.progress = item.progressJson;
  if (item.status === "DONE") body.result = item.resultJson;
  if (item.status === "FAILED" || item.status === "CANCELLED") body.error = { code: item.errorCode ?? "work_failed", message: item.errorMessage ?? "This task failed. Try again." };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}, { source: "api" });
