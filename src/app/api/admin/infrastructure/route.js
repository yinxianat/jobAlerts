import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { getInfrastructure } from "#lib/admin/overview.js";
import { verifyTransport } from "#lib/mailer.js";

export const dynamic = "force-dynamic";

/** GET [?smtp=1] -> {environment (names + presence only), nodeEnv, railway, build, database, migrations, worker, smtp, ai, usajobs, smtpProbe?}. */
export const GET = withErrorHandling(async (request) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const probe = new URL(request.url).searchParams.get("smtp") === "1";
  const [infrastructure, smtpProbe] = await Promise.all([getInfrastructure(), probe ? verifyTransport() : Promise.resolve(undefined)]);
  return Response.json({ ...infrastructure, ...(smtpProbe ? { smtpProbe } : {}) }, { headers: { "Cache-Control": "no-store" } });
}, { source: "admin" });
