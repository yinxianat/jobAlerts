import { badRequest, parseJsonBody, withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { expectedErrorResponse } from "#lib/catalog/respond.js";
import { applyFactsProposal, getCompanyFacts } from "#lib/companies/research/facts.js";
import { codeResponse } from "#lib/errors/platform-codes.js";

export const dynamic = "force-dynamic";

const FIELDS = ["sector", "pension", "website", "hqCity", "hqState", "retirementSystem"];

/** GET → {facts} (the same object as GET /api/companies/:id's `facts`). 403 for non-admins, 404. */
export const GET = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const facts = typeof id === "string" && id.length <= 64 ? await getCompanyFacts(auth.user, id) : null;
  if (!facts) return codeResponse("not_found", { message: "That company doesn't exist." });
  return Response.json({ facts }, { headers: { "Cache-Control": "no-store" } });
}, { source: "admin" });

/**
 * POST {action:"apply"|"dismiss", fields?:string[]} → {applied, dismissed, company}: apply or dismiss the
 * pending facts proposal (V1-18). Measured values are never overwritten. AdminAudit
 * company.facts_proposal_apply / company.facts_proposal_dismiss. 404, 409 invalid_input (no proposal).
 */
export const POST = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const body = await parseJsonBody(request);
  if (!body.ok || !["apply", "dismiss"].includes(body.data.action)) return badRequest("Choose apply or dismiss.", "action");
  const fields = body.data.fields;
  if (fields !== undefined && (!Array.isArray(fields) || fields.length === 0 || fields.some((f) => !FIELDS.includes(f)))) return badRequest("Choose which facts to apply.", "fields");
  try {
    return Response.json(await applyFactsProposal(auth.user, String(id), { action: body.data.action, fields: fields ?? null }));
  } catch (err) {
    const res = expectedErrorResponse(err);
    if (res) return res;
    throw err;
  }
}, { source: "admin" });
