import { userRoute } from "#lib/catalog/respond.js";
import { JOB_SORTS, listJobs } from "#lib/tracking/service.js";
import { ENUMS, JOB_TABS } from "#lib/catalog/index.js";
import { ROLE_FAMILY_KEYS } from "#lib/catalog/role-families.js";

/**
 * GET /api/jobs?tab=new|saved|applied|interviewing|offer|archive&company=&sector=&pension=&workplace=&family=&posted=&sort=newest|score|company|updated&hidden=1&cursor=
 * → {jobs:[match], counts:{new, saved, applied, interviewing, offer, archive}, nextCursor}.
 */
export const GET = userRoute(async (request, { user }) => {
  const sp = new URL(request.url).searchParams;
  const pick = (k, list) => (list.includes(sp.get(k)) ? sp.get(k) : undefined);
  const posted = Number.parseInt(sp.get("posted") ?? "", 10);
  const cursor = Number.parseInt(sp.get("cursor") ?? "", 10);
  const company = /^[A-Za-z0-9_-]{1,64}$/.test(sp.get("company") ?? "") ? sp.get("company") : undefined;
  return Response.json(
    await listJobs(user.id, {
      tab: pick("tab", JOB_TABS) ?? (sp.get("status") ? undefined : "new"),
      company,
      sector: pick("sector", ENUMS.Sector),
      pension: pick("pension", ENUMS.PensionStatus),
      workplace: pick("workplace", ENUMS.Workplace),
      family: pick("family", ROLE_FAMILY_KEYS),
      posted: Number.isInteger(posted) && posted > 0 && posted <= 365 ? posted : undefined,
      sort: pick("sort", JOB_SORTS),
      hidden: sp.get("hidden") === "1",
      cursor: Number.isInteger(cursor) && cursor > 0 ? cursor : undefined,
      staleDays: user.staleDays,
    })
  );
});
