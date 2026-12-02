import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { getCheckRun } from "#lib/admin/overview.js";
import { codeResponse } from "#lib/errors/platform-codes.js";

export const dynamic = "force-dynamic";

/** GET -> {run, checks:[{outcome, errorCode, httpStatus, jobCount, complete, newCount, closedCount, durationMs, source, company}]} · 404. */
export const GET = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const run = await getCheckRun(String(id));
  return run ? Response.json(run, { headers: { "Cache-Control": "no-store" } }) : codeResponse("not_found");
}, { source: "admin" });
