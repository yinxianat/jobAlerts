import { badRequest, parseJsonBody, requireString } from "#lib/http.js";
import { userRoute } from "#lib/catalog/respond.js";
import { removeCompanyWatch, updateCompanyWatch } from "#lib/companies/service.js";
import { COMPANY_NAME_MAX, NOTE_MAX } from "#lib/limits.js";

/** PATCH /api/companies/:id/watch {isTarget?, notes?, displayName?} → {watch}. */
export const PATCH = userRoute(async (request, { user, params }) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send the changes as a JSON object.");
  const d = body.data;
  const changes = {};
  if (d.isTarget !== undefined) {
    if (typeof d.isTarget !== "boolean") return badRequest("Choose target or not.", "isTarget");
    changes.isTarget = d.isTarget;
  }
  for (const [k, max] of [["notes", NOTE_MAX], ["displayName", COMPANY_NAME_MAX]]) {
    if (d[k] === undefined) continue;
    if (d[k] === null || d[k] === "") changes[k] = null;
    else {
      const v = requireString(d[k], { maxLength: max });
      if (!v) return badRequest(`Use up to ${max} characters.`, k);
      changes[k] = v;
    }
  }
  if (Object.keys(changes).length === 0) return badRequest("Send isTarget, notes or displayName.", "isTarget");
  return Response.json({ watch: await updateCompanyWatch(user.id, params.id, changes) });
});

/** DELETE /api/companies/:id/watch → 200 (the undo window is client-side). */
export const DELETE = userRoute(async (request, { user, params }) => {
  await removeCompanyWatch(user.id, params.id);
  return Response.json({ ok: true });
});
