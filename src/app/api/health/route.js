/** Adapted from AhaReading src/app/api/health/route.js on 2026-11-27 (worker heartbeat added). */
import prisma from "#lib/db.js";
import { isProduction } from "#lib/env.js";
import { smtpState } from "#lib/mailer.js";
import { getConfigFindings, getWorkerStatus, addWorkerFinding, HEALTH_IMPACT } from "#lib/admin/diagnostics.js";
import { aiBackend } from "#lib/ai/client.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { alertError } from "#lib/alerts.js";
import { HEALTH_DB_PROBE_MS } from "#lib/timeouts.js";

export const dynamic = "force-dynamic";

// A count on a real table, not SELECT 1: an empty unmigrated database must fail. Bounded, so a
// blackholed database answers 503 in 3 s instead of hanging the healthcheck.
async function probeDatabase() {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ check: "timeout", fatal: "database_timeout" }), HEALTH_DB_PROBE_MS);
  });
  const probe = prisma.user.count().then(
    () => ({ check: "ok" }),
    (err) => (err?.code === "P2021" || /42P01|does not exist/i.test(err?.message ?? "")
      ? { check: "no_schema", fatal: "migrations_not_applied" }
      : { check: "unreachable", fatal: "database_unreachable" }),
  );
  try {
    return await Promise.race([probe, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function wantsDetail(request) {
  if (!isProduction()) return true;
  try {
    return !(await requireAdmin(request)).response;
  } catch {
    return false;
  }
}

/**
 * Deploy healthcheck (plan §21, Leeway rule 45). 503 "unhealthy" when the app can't work:
 * database unreachable/slow/unmigrated, a missing/weak/placeholder secret, unusable BASE_URL or
 * unsafe production config. 200 "degraded" when it serves but something is missing: worker
 * heartbeat stale or waiting for migrations, no AI key, SMTP absent or failing, no USAJOBS key.
 * Problem names only, never values; in production only an admin sees the detail.
 * @param {Request} [request]
 */
export async function GET(request) {
  const db = await probeDatabase();
  const fatal = db.fatal ? [db.fatal] : [];
  const warnings = [];
  const findings = getConfigFindings();
  let worker = { state: "unknown", ageMs: null };
  if (!db.fatal) {
    worker = await getWorkerStatus().catch(() => ({ state: "unknown", ageMs: null }));
    addWorkerFinding(worker, (code) => findings.push({ code }));
  }
  for (const f of findings) {
    if (HEALTH_IMPACT[f.code] === "fatal") fatal.push(f.code);
    else if (HEALTH_IMPACT[f.code] === "warning") warnings.push(f.code);
  }
  const status = fatal.length > 0 ? "unhealthy" : warnings.length > 0 ? "degraded" : "ok";
  if (fatal.length > 0) alertError("system", "Health check returned 503", { fatal }).catch(() => {});

  const init = { status: fatal.length > 0 ? 503 : 200, headers: { "Cache-Control": "no-store" } };
  const timestamp = new Date().toISOString();
  if (!request || !(await wantsDetail(request))) return Response.json({ status, timestamp }, init);
  const checks = { database: db.check, worker: worker.state, workerAgeMs: worker.ageMs, ai: aiBackend(), smtp: smtpState() };
  return Response.json({ status, checks, fatal, warnings, timestamp }, init);
}
