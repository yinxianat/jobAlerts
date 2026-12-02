import prisma from "#lib/db.js";
import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { retry } from "#lib/jobs/queue.js";
import { codeResponse } from "#lib/errors/platform-codes.js";

/** POST -> 200 {ok, status:"queued"} · 404 · 409 work_not_retryable (not FAILED/CANCELLED, or an identical item is already active). */
export const POST = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const outcome = await retry(String(id));
  if (outcome === "not_found") return codeResponse("not_found");
  if (outcome !== "queued") return codeResponse("work_not_retryable", outcome === "duplicate_active" ? { message: "An identical task is already queued or running." } : {});
  await prisma.adminAudit.create({ data: { actorId: auth.user.id, action: "work.retry", targetType: "WorkItem", targetId: String(id) } });
  return Response.json({ ok: true, status: "queued" });
}, { source: "admin" });
