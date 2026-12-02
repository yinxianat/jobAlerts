import { parseJsonBody, badRequest } from "#lib/http.js";
import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { getSettings, updateSettings } from "#lib/admin/overview.js";

export const dynamic = "force-dynamic";

/** GET -> {registrationOpen, updatedAt, updatedById}. */
export const GET = withErrorHandling(async (request) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  return Response.json(await getSettings(), { headers: { "Cache-Control": "no-store" } });
}, { source: "admin" });

/** PATCH {registrationOpen:boolean} -> settings; written to AdminAudit. */
export const PATCH = withErrorHandling(async (request) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const body = await parseJsonBody(request);
  if (!body.ok || typeof body.data.registrationOpen !== "boolean") return badRequest("Choose open or closed.", "registrationOpen");
  return Response.json(await updateSettings({ registrationOpen: body.data.registrationOpen, actorId: auth.user.id }));
}, { source: "admin" });
