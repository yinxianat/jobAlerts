import { badRequest, parseJsonBody, requireString } from "#lib/http.js";
import { userRoute } from "#lib/catalog/respond.js";
import { addCompany, listCompanies } from "#lib/companies/service.js";
import { addCompaniesFromSearch } from "#lib/companies/research/search.js";
import { ENUMS } from "#lib/catalog/index.js";
import { COMPANY_NAME_MAX, LABEL_MAX } from "#lib/limits.js";

/** GET /api/companies?filter=all|targets|attention&sector=&q= → {companies}. */
export const GET = userRoute(async (request, { user }) => {
  const sp = new URL(request.url).searchParams;
  const filter = ["all", "targets", "attention"].includes(sp.get("filter")) ? sp.get("filter") : "all";
  const sector = ENUMS.Sector.includes(sp.get("sector")) ? sp.get("sector") : null;
  const q = (sp.get("q") ?? "").trim().slice(0, COMPANY_NAME_MAX) || null;
  return Response.json({ companies: await listCompanies(user.id, { filter, sector, q }) });
});

/**
 * POST /api/companies {probeWorkItemId, companyName?, label?, addAnyway?} → 201 {company, source, watch, firstCheckRunId, matchWorkItemId}.
 * Phase 2 F1 (V1-17): {probeWorkItemIds:[1..5], companyName?, label?} adds one company from several of the
 * caller's search probes in one transaction → 201 {company, source, sources, watch, firstCheckRunId, matchWorkItemId, factsWorkItemId}.
 */
export const POST = userRoute(async (request, { user }) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Check the page first, then add it.", "probeWorkItemId");
  const d = body.data;
  let companyName = null;
  if (d.companyName !== undefined && d.companyName !== null && d.companyName !== "") {
    companyName = requireString(d.companyName, { maxLength: COMPANY_NAME_MAX });
    if (!companyName) return badRequest(`Use up to ${COMPANY_NAME_MAX} characters for the company name.`, "companyName");
  }
  let label = null;
  if (d.label !== undefined && d.label !== null && d.label !== "") {
    label = requireString(d.label, { maxLength: LABEL_MAX });
    if (!label) return badRequest(`Use up to ${LABEL_MAX} characters for the label.`, "label");
  }
  if (d.probeWorkItemIds !== undefined) {
    const ids = d.probeWorkItemIds;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 5 || ids.some((x) => typeof x !== "string" || !x || x.length > 64)) return badRequest("Choose between 1 and 5 hiring pages to add.", "probeWorkItemIds");
    return Response.json(await addCompaniesFromSearch(user, { probeWorkItemIds: ids, companyName, label }), { status: 201 });
  }
  if (d.addAnyway !== undefined && typeof d.addAnyway !== "boolean") return badRequest("addAnyway must be true or false.", "addAnyway");
  const r = await addCompany(user, { probeWorkItemId: d.probeWorkItemId, companyName, label, addAnyway: d.addAnyway === true });
  return Response.json(r, { status: 201 });
});
