import prisma from "#lib/db.js";
import { badRequest, parseJsonBody } from "#lib/http.js";
import { userRoute } from "#lib/catalog/respond.js";
import { FeatureError } from "#lib/catalog/error-codes.js";
import { consumeCheckNow, startManualRun, userActiveSourceIds } from "#lib/sources/watch.js";

/** POST /api/check-runs {companyId?} → 202 {checkRunId}; 1 per 10 min per user (429 rate_limited {retryAfter}). */
export const POST = userRoute(async (request, { user }) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send {} or {companyId}.");
  const { companyId } = body.data;
  if (companyId !== undefined && (typeof companyId !== "string" || !companyId)) return badRequest("Pick a company.", "companyId");
  if (companyId && !(await prisma.watchedCompany.findUnique({ where: { userId_companyId: { userId: user.id, companyId } } }))) {
    throw new FeatureError(404, "not_found", "We couldn't find that company in your list.");
  }
  const sourceIds = await userActiveSourceIds(user.id, { companyId });
  if (sourceIds.length === 0) throw new FeatureError(409, "no_sources");
  consumeCheckNow(user.id);
  return Response.json(await startManualRun({ userId: user.id, sourceIds, companyId: companyId ?? null }), { status: 202 });
});
