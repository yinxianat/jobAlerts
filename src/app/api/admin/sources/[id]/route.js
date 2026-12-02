import { parseJsonBody, badRequest, withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { setSourceAdminPause } from "#lib/admin/sources.js";
import { getSource } from "#lib/admin/overview.js";

export const dynamic = "force-dynamic";

/** GET -> {source:{…list-row fields}, checks:[last 5]} (R2-13, Frontend R-1). 403 for non-admins, 404. */
export const GET = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const out = typeof id === "string" && id.length <= 64 ? await getSource(id) : null;
  if (!out) return codeResponse("not_found", { message: "That source doesn't exist. Refresh the list." });
  return Response.json(out, { headers: { "Cache-Control": "no-store" } });
}, { source: "admin" });
import { codeResponse } from "#lib/errors/platform-codes.js";

/** PATCH {paused:boolean} -> {source:{id, adminPausedAt}}: global admin pause (no checks while set). AdminAudit. 404. */
export const PATCH = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const body = await parseJsonBody(request);
  if (!body.ok || typeof body.data.paused !== "boolean") return badRequest("Choose paused or not.", "paused");
  const result = await setSourceAdminPause({ sourceId: String(id), paused: body.data.paused, actorId: auth.user.id });
  return result.ok ? Response.json({ source: result.source }) : codeResponse("not_found", { message: "That source doesn't exist. Refresh the list." });
}, { source: "admin" });
