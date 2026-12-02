import { withErrorHandling } from "#lib/http.js";
import { requireUser } from "#lib/auth/guards.js";
import { cancel } from "#lib/jobs/queue.js";
import { codeResponse } from "#lib/errors/platform-codes.js";

/** POST -> 200 {ok:true, status:"cancelled"} · 404 not the caller's · 409 work_not_cancellable (already finished). */
export const POST = withErrorHandling(async (request, { params }) => {
  const auth = await requireUser(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const outcome = await cancel(String(id), auth.user.id);
  if (outcome === "not_found") return codeResponse("not_found", { message: "We couldn't find that task." });
  if (outcome === "finished") return codeResponse("work_not_cancellable");
  return Response.json({ ok: true, status: "cancelled" });
}, { source: "api" });
