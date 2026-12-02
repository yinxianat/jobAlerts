import { badRequest, parseJsonBody, requireString } from "#lib/http.js";
import { userRoute } from "#lib/catalog/respond.js";
import { addCompanySource } from "#lib/companies/service.js";
import { LABEL_MAX } from "#lib/limits.js";

/**
 * POST /api/companies/:id/sources {probeWorkItemId, label?, addAnyway?} → 201 {source, firstCheckRunId, matchWorkItemId}.
 * 404 unless the caller watches the company; 409 source_belongs_to_other_company {companyId}; 409 already_watching.
 */
export const POST = userRoute(async (request, { user, params }) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Check the page first, then add it.", "probeWorkItemId");
  const d = body.data;
  let label = null;
  if (d.label !== undefined && d.label !== null && d.label !== "") {
    label = requireString(d.label, { maxLength: LABEL_MAX });
    if (!label) return badRequest(`Use up to ${LABEL_MAX} characters for the label.`, "label");
  }
  if (d.addAnyway !== undefined && typeof d.addAnyway !== "boolean") return badRequest("addAnyway must be true or false.", "addAnyway");
  return Response.json(await addCompanySource(user, params.id, { probeWorkItemId: d.probeWorkItemId, label, addAnyway: d.addAnyway === true }), { status: 201 });
});
