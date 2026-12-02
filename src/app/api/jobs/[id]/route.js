import { badRequest, parseJsonBody } from "#lib/http.js";
import { userRoute } from "#lib/catalog/respond.js";
import { getJob, updateJob, validateJobPatch } from "#lib/tracking/service.js";

/** GET /api/jobs/:id → {job (with posting.descriptionText), events}. Never changes status. */
export const GET = userRoute(async (request, { user, params }) => Response.json(await getJob(user.id, params.id, { staleDays: user.staleDays })));

/** PATCH /api/jobs/:id {status?, at?, note?, notes?} → {job}; a status change writes a JobStatusEvent. */
export const PATCH = userRoute(async (request, { user, params }) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send the changes as a JSON object.");
  const v = validateJobPatch(body.data);
  if (!v.ok) return badRequest(v.message, v.field);
  return Response.json(await updateJob(user.id, params.id, v.changes, { staleDays: user.staleDays }));
});
