import { badRequest, parseJsonBody, requireString } from "#lib/http.js";
import { userRoute } from "#lib/catalog/respond.js";
import { removeSourceWatch, updateSourceWatch } from "#lib/sources/watch.js";
import { LABEL_MAX } from "#lib/limits.js";

/** PATCH /api/sources/:id/watch {paused?, label?} → {watch} (the caller's own settings only). */
export const PATCH = userRoute(async (request, { user, params }) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send the changes as a JSON object.");
  const changes = {};
  if (body.data.paused !== undefined) {
    if (typeof body.data.paused !== "boolean") return badRequest("Choose paused or not.", "paused");
    changes.paused = body.data.paused;
  }
  if (body.data.label !== undefined) {
    if (body.data.label === null || body.data.label === "") changes.label = null;
    else {
      const label = requireString(body.data.label, { maxLength: LABEL_MAX });
      if (!label) return badRequest(`Use up to ${LABEL_MAX} characters for the label.`, "label");
      changes.label = label;
    }
  }
  if (Object.keys(changes).length === 0) return badRequest("Send paused or label.", "paused");
  const w = await updateSourceWatch(user.id, params.id, changes);
  return Response.json({ watch: { sourceId: w.sourceId, paused: w.paused, label: w.label } });
});

/** DELETE /api/sources/:id/watch → 200 (removed for the caller only). */
export const DELETE = userRoute(async (request, { user, params }) => {
  await removeSourceWatch(user.id, params.id);
  return Response.json({ ok: true });
});
