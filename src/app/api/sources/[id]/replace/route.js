import { badRequest, parseJsonBody } from "#lib/http.js";
import { userRoute } from "#lib/catalog/respond.js";
import { replaceSource } from "#lib/sources/watch.js";

/** POST /api/sources/:id/replace {probeWorkItemId} → {source, checkRunId, matchWorkItemId}. */
export const POST = userRoute(async (request, { user, params }) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Check the new page first.", "probeWorkItemId");
  const r = await replaceSource(user, params.id, body.data.probeWorkItemId);
  return Response.json({ source: { id: r.source.id, url: r.source.url, platform: r.source.platform, status: r.source.status }, checkRunId: r.checkRunId, matchWorkItemId: r.matchWorkItemId });
});
