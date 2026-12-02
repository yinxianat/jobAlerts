import prisma from "#lib/db.js";
import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { cancel } from "#lib/jobs/queue.js";
import { codeResponse } from "#lib/errors/platform-codes.js";

/** POST -> 200 {ok, status:"cancelled"} · 404 · 409 work_not_cancellable. Any user's item. */
export const POST = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const outcome = await cancel(String(id), null, { isAdmin: true });
  if (outcome === "not_found") return codeResponse("not_found");
  if (outcome !== "cancelled") return codeResponse("work_not_cancellable");
  await prisma.adminAudit.create({ data: { actorId: auth.user.id, action: "work.cancel", targetType: "WorkItem", targetId: String(id) } });
  return Response.json({ ok: true, status: "cancelled" });
}, { source: "admin" });
