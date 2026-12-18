import { badRequest, parseJsonBody } from "#lib/http.js";
import { askPrep, cancelPrepJob, deletePrep, getPrep, validatePrepAsk } from "#lib/mall/prep.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** GET /api/mall/prep/[id] → {prep, worker?} (owner only; 404 prep_not_found otherwise). */
export const GET = storyRoute(async (_request, { user, params }) => privateJson(await getPrep(user, params.id)));

/**
 * POST /api/mall/prep/[id] {mode: "new"|"candidates"|"redo_candidate"|"redo_answer", candidateId?, questionId?}
 * → 202 {prep}: makes everything, all candidates, one candidate or one answer again.
 */
export const POST = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send what to make again as a JSON object.");
    const v = validatePrepAsk(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await askPrep(user, params.id, v.value), 202);
  },
  { write: true }
);

/** DELETE /api/mall/prep/[id] → {deleted:true}; with ?job=1 → {prep}: only stops the job in the works. */
export const DELETE = storyRoute(
  async (request, { user, params }) => {
    if (new URL(request.url).searchParams.get("job") === "1") return privateJson(await cancelPrepJob(user, params.id));
    return privateJson(await deletePrep(user, params.id));
  },
  { write: true }
);
