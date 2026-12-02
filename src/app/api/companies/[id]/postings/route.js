import { userRoute } from "#lib/catalog/respond.js";
import { listCompanyPostings } from "#lib/companies/service.js";

/** GET /api/companies/:id/postings?mine=1&cursor= → {postings, nextCursor}. */
export const GET = userRoute(async (request, { user, params }) => {
  const sp = new URL(request.url).searchParams;
  const cursor = /^[A-Za-z0-9_-]{1,64}$/.test(sp.get("cursor") ?? "") ? sp.get("cursor") : null;
  return Response.json(await listCompanyPostings(user, params.id, { mine: sp.get("mine") === "1", cursor }));
});
