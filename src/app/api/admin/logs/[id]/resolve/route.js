import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { resolveLog } from "#lib/admin/overview.js";
import { codeResponse } from "#lib/errors/platform-codes.js";

/** POST -> 200 {ok, id, resolvedAt} · 404. Hidden until the same fingerprint recurs. */
export const POST = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const result = typeof id === "string" && id.length <= 64 ? await resolveLog(id) : null;
  return result ? Response.json({ ok: true, ...result }) : codeResponse("not_found", { message: "That log entry doesn't exist. Refresh the list." });
}, { source: "admin" });
