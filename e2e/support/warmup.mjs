// Global setup: compile every page and the main API routes once, so a cold `next dev` doesn't
// HMR-reload pages mid-test (AhaReading lesson).
const BASE = "http://localhost:3100";
const ROUTES = ["/", "/login", "/register", "/verify", "/setup-account", "/forgot", "/reset", "/onboarding", "/mall", "/mall/leadership", "/mall/samples", "/today", "/jobs", "/jobs/x", "/companies", "/companies/new", "/companies/x", "/profile", "/settings", "/admin", "/nope-404",
  "/api/auth/me", "/api/auth/config", "/api/today", "/api/jobs", "/api/companies", "/api/profile", "/api/sessions", "/api/admin/overview", "/api/check-runs/x", "/api/work/x", "/api/companies/x", "/api/jobs/x"];
export default async function warmup() {
  const started = Date.now();
  await Promise.all(ROUTES.map(async (path) => {
    try { await fetch(`${BASE}${path}`, { redirect: "manual", signal: AbortSignal.timeout(180_000) }); } catch {}
  }));
  console.log(`[warmup] compiled ${ROUTES.length} routes in ${Math.round((Date.now() - started) / 1000)}s`);
}
