import { badRequest, parseJsonBody } from "#lib/http.js";
import { userRoute } from "#lib/catalog/respond.js";
import { getProfile, saveProfile, validateProfile } from "#lib/matching/profile.js";

/** GET /api/profile → {profile} (empty defaults when none). */
export const GET = userRoute(async (request, { user }) => Response.json({ profile: await getProfile(user.id) }));

/** PUT /api/profile {titles, roleFamilies?, skills, seniorities, locations, remoteOk, onsiteOk, salaryMin?, excludeKeywords} → {profile, rescoreWorkItemId}. */
export const PUT = userRoute(async (request, { user }) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send your profile as a JSON object.");
  const v = validateProfile(body.data);
  if (!v.ok) return badRequest(v.message, v.field);
  return Response.json(await saveProfile(user.id, v.profile));
});
