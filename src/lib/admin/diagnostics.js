/**
 * Diagnostic findings, derived on every read and never stored (Leeway rule 43). Adapted from
 * AhaReading src/lib/diagnostics.js on 2026-11-27, with the CareerPlans findings of plan §21.
 * This is the one catalogue: /api/health is a view of it (HEALTH_IMPACT says which codes make
 * health fatal or degraded), so health and the admin lanes can't disagree. Every finding has
 * a remediation (Leeway rule 49g).
 */
import prisma from "../db.js";
import { getAdminEmails, isProduction, isSet, secretProblem, unsafeConfigProblems, MIN_SECRET_LENGTH } from "../env.js";
import { baseUrlProblem } from "../base-url.js";
import { smtpState, deliveryHealth } from "../mailer.js";
import { aiBackend } from "../ai/client.js";
import { budgetSettings } from "../ai/budget.js";
import { HEARTBEAT_STALE_MS } from "../timeouts.js";
import { localNow, startOfLocalDay, isAtOrAfterLocalTime, dailyRunLocalTime } from "../time.js";
import { WAITING_VERSION } from "../jobs/queue.js";

export const SEVERITIES = ["high", "medium", "low"];
const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 };

/** One catalogue of titles so wording can't drift between emitters. */
export const FINDING_TITLES = {
  missing_session_secret: "SESSION_SECRET is not set",
  weak_session_secret: "SESSION_SECRET is too short",
  placeholder_session_secret: "SESSION_SECRET is the template placeholder",
  missing_email_token_secret: "EMAIL_TOKEN_SECRET is not set",
  weak_email_token_secret: "EMAIL_TOKEN_SECRET is too short",
  placeholder_email_token_secret: "EMAIL_TOKEN_SECRET is the template placeholder",
  missing_base_url: "BASE_URL is not set",
  base_url_unresolved_template: "BASE_URL contains an unexpanded template",
  base_url_invalid: "BASE_URL is not a valid URL",
  unsafe_production_config: "Unsafe configuration in production",
  no_ai_key: "No Anthropic API key",
  mock_ai_active: "Mock AI is active",
  ai_budget_env_invalid: "An AI budget setting is invalid",
  smtp_not_configured: "Email delivery is not configured",
  smtp_credentials_incomplete: "SMTP credentials are incomplete",
  smtp_recent_failure: "Recent email delivery failed",
  no_usajobs_key: "USAJOBS key is not set",
  no_admin_emails: "No bootstrap administrators configured",
  no_active_admin: "No active administrator",
  worker_never_seen: "The worker has never reported in",
  worker_heartbeat_stale: "The worker has stopped reporting",
  worker_waiting_for_migrations: "The worker is waiting for migrations",
  daily_run_not_started: "Today's daily run hasn't started",
  daily_run_mostly_failed: "Most sources failed in today's run",
  platform_adapter_broken: "Several sources on one platform failed the same way",
  queue_backlog: "Work is waiting in the queue",
  ai_spend_near_ceiling: "AI spend is near the daily ceiling",
  critical_logged: "Critical errors recorded recently",
  errors_logged: "Errors recorded recently",
  ai_failures: "AI calls failing",
  query_failed: "A diagnostics query failed",
};

/** What a finding means for GET /api/health: "fatal" → 503, "warning" → 200 degraded. */
export const HEALTH_IMPACT = {
  missing_session_secret: "fatal",
  weak_session_secret: "fatal",
  placeholder_session_secret: "fatal",
  missing_email_token_secret: "fatal",
  weak_email_token_secret: "fatal",
  placeholder_email_token_secret: "fatal",
  missing_base_url: "fatal",
  base_url_unresolved_template: "fatal",
  base_url_invalid: "fatal",
  unsafe_production_config: "fatal",
  no_ai_key: "warning",
  smtp_not_configured: "warning",
  smtp_credentials_incomplete: "warning",
  smtp_recent_failure: "warning",
  no_usajobs_key: "warning",
  worker_never_seen: "warning",
  worker_heartbeat_stale: "warning",
  worker_waiting_for_migrations: "warning",
};

function collector() {
  const findings = [];
  const add = (code, severity, detail, remediation, evidence) =>
    findings.push({ code, severity, title: FINDING_TITLES[code], detail, remediation, ...(evidence ? { evidence } : {}) });
  return { findings, add };
}

/**
 * Configuration-only findings (no database). Used by health and admin.
 * @returns {Array<{code:string, severity:"high"|"medium"|"low", title:string, detail:string, remediation:string}>}
 */
export function getConfigFindings() {
  const { findings, add } = collector();
  for (const [name, key] of [["SESSION_SECRET", "session_secret"], ["EMAIL_TOKEN_SECRET", "email_token_secret"]]) {
    const problem = secretProblem(name);
    if (problem) {
      add(`${problem}_${key}`, "high",
        problem === "weak" ? `${name} is shorter than ${MIN_SECRET_LENGTH} bytes, so it is refused and sign-in fails.` : `${name} is ${problem === "missing" ? "not set" : "still the .env.example placeholder"}, so sign-in fails closed.`,
        `Set ${name} to the output of \`openssl rand -hex 32\` (different from the other secret) and redeploy.`);
    }
  }
  const urlProblem = baseUrlProblem();
  if (urlProblem && isProduction()) {
    add(urlProblem === "missing" ? "missing_base_url" : `base_url_${urlProblem}`, "high", "Email links and the same-origin check can't be built.",
      "Set BASE_URL to the public https origin, e.g. https://your-app.up.railway.app (no ${...} templates).");
  }
  const unsafe = unsafeConfigProblems().filter((p) => !/secret/.test(p));
  if (unsafe.length > 0) {
    add("unsafe_production_config", "high", `Production configuration problems: ${unsafe.join(", ")}.`,
      "Remove AI_MOCK, SOURCE_FETCH_ALLOWLIST and DEV_EMAIL_LINKS from the service, use an https BASE_URL and NODE_ENV=production, then redeploy.");
  }
  const backend = aiBackend();
  if (backend === "none") add("no_ai_key", "high", "AI features can't run: the story coach, company research, AI matching and daily questions are off.", "Set ANTHROPIC_API_KEY on both Railway services (web and worker), then redeploy.");
  if (backend === "mock") add("mock_ai_active", "low", "AI_MOCK=1: AI answers are deterministic test text.", "Unset AI_MOCK to use the real API. (The mock can't run in production.)");
  const invalidBudgets = budgetSettings().invalid;
  if (invalidBudgets.length > 0) {
    add("ai_budget_env_invalid", "high", `${invalidBudgets.join(", ")} is not a positive number, so the default is used.`, "Set it to a positive whole number of cents, or remove it to use the default.");
  }
  const smtp = smtpState();
  if (smtp === "not_configured") {
    add("smtp_not_configured", isProduction() ? "high" : "low",
      isProduction() ? "Verification, invite and reset emails can't be sent, so nobody new can sign up." : "Development: emails are printed to the server console (and returned as devLink with DEV_EMAIL_LINKS=1).",
      "Set SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASS (or SMTP_USERNAME/SMTP_PASSWORD).");
  } else if (smtp === "credentials_incomplete") {
    add("smtp_credentials_incomplete", "high", "SMTP_HOST is set but the user or password is missing, so every send is rejected.", "Set SMTP_USER/SMTP_PASS (or SMTP_USERNAME/SMTP_PASSWORD) on the service.");
  } else {
    const delivery = deliveryHealth();
    if (delivery.degraded) add("smtp_recent_failure", "high", `The last send failed in the past 10 minutes (${delivery.reason}).`, "Open the Errors tab for the classified failure and its remedy, or run the SMTP probe in Infrastructure.");
  }
  if (!isSet("USAJOBS_API_KEY")) add("no_usajobs_key", "low", "USAJOBS sources can't be checked.", "Get a free key at developer.usajobs.gov and set USAJOBS_API_KEY and USAJOBS_USER_AGENT_EMAIL.");
  if (getAdminEmails().length === 0) add("no_admin_emails", "low", "Nobody is promoted to admin at verification.", "Set ADMIN_EMAILS to a comma-separated list of administrator addresses if you need to bootstrap one.");
  return findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

/**
 * Worker liveness from WorkerHeartbeat (the newest row).
 * @param {{now?:number}} [options]
 * @returns {Promise<{state:"ok"|"stale"|"never_seen"|"waiting_for_migrations", ageMs:number|null, version:string|null}>}
 */
export async function getWorkerStatus({ now = Date.now() } = {}) {
  // Skip the web process's inline runner (INLINE_WORKER_PREFIX in jobs/inline-runner.js): it only runs
  // Skill Mall AI jobs. Admins need to see the standalone worker's state because that worker alone
  // runs the 06:00 scheduled talks, source checks, match scoring and maintenance.
  const beat = await prisma.workerHeartbeat.findFirst({ where: { NOT: { id: { startsWith: "web-inline:" } } }, orderBy: { seenAt: "desc" } });
  if (!beat) return { state: "never_seen", ageMs: null, version: null };
  const ageMs = now - beat.seenAt.getTime();
  if (ageMs > HEARTBEAT_STALE_MS) return { state: "stale", ageMs, version: beat.version };
  if (beat.version === WAITING_VERSION) return { state: "waiting_for_migrations", ageMs, version: beat.version };
  return { state: "ok", ageMs, version: beat.version };
}

/**
 * Add the worker finding for a status, if any.
 * @param {{state:string, ageMs:number|null}} status
 * @param {(code:string, severity:string, detail:string, remediation:string, evidence?:object)=>void} add
 */
export function addWorkerFinding(status, add) {
  if (status.state === "never_seen") add("worker_never_seen", "high", "The standalone worker service has no heartbeat, so the 06:00 run, source checks and maintenance aren't running. Skill Mall jobs still run on the web service.", "Deploy the worker service (node scripts/worker.mjs) with the same variables as web; see docs/deploy.md.");
  if (status.state === "stale") add("worker_heartbeat_stale", "high", `The standalone worker's last heartbeat was ${Math.round(status.ageMs / 60000)} minutes ago, so the 06:00 run and source checks aren't running. Skill Mall jobs still run on the web service.`, "Open the worker service's logs on Railway and restart it; check DATABASE_URL on the worker.", { ageMs: status.ageMs });
  if (status.state === "waiting_for_migrations") add("worker_waiting_for_migrations", "high", "The worker is up but the database lacks a migration, so it won't claim work.", "Run `npx prisma migrate deploy` (the web service's pre-deploy step) and check that it succeeded.");
}

async function safely(add, fn) {
  try {
    await fn();
  } catch {
    add("query_failed", "medium", "One diagnostics query failed, so this list may be incomplete.", "Check the database: run GET /api/health and confirm migrations are applied.");
  }
}

/**
 * All findings: configuration plus runtime evidence, sorted high → low.
 * @returns {Promise<Array<{code:string, severity:string, title:string, detail:string, remediation:string, evidence?:object}>>}
 */
export async function getFindings() {
  const { findings, add } = collector();
  findings.push(...getConfigFindings());
  const now = new Date();
  const local = localNow(undefined, now);
  const dayStart = startOfLocalDay(now);
  const since24h = new Date(now.getTime() - 24 * 3600_000);

  await safely(add, async () => addWorkerFinding(await getWorkerStatus(), add));

  await safely(add, async () => {
    const run = await prisma.checkRun.findUnique({ where: { scheduleKey: `daily:${local.date}` } });
    const [h, m] = dailyRunLocalTime().split(":").map(Number);
    const graceTime = `${String(h + Math.floor((m + 30) / 60)).padStart(2, "0")}:${String((m + 30) % 60).padStart(2, "0")}`;
    if (!run && h < 23 && isAtOrAfterLocalTime(now, graceTime)) {
      add("daily_run_not_started", "high", `No daily run exists for ${local.date}, 30 minutes after ${dailyRunLocalTime()} local time.`, "Check the worker heartbeat and its logs; the scheduler creates the run on its next tick once the worker is healthy.");
    }
    if (run && run.sourcesTotal > 0 && run.sourcesFailed / run.sourcesTotal > 0.5) {
      add("daily_run_mostly_failed", "high", `${run.sourcesFailed} of ${run.sourcesTotal} sources failed in today's run.`, "Open Check runs → today's run and group failures by error code; a shared code usually means one adapter or the network broke.", { runId: run.id });
    }
    if (run) {
      const groups = await prisma.$queryRaw`
        SELECT s."platform"::text AS platform, c."errorCode" AS code, count(*)::int AS n
        FROM "SourceCheck" c JOIN "CompanySource" s ON s."id" = c."sourceId"
        WHERE c."runId" = ${run.id} AND c."outcome" = 'FAILED' AND c."errorCode" IS NOT NULL
        GROUP BY 1, 2 HAVING count(*) >= 3`;
      for (const g of groups) {
        add("platform_adapter_broken", "high", `${g.n} ${g.platform} sources failed with ${g.code} in today's run.`, `The ${g.platform} adapter or its API probably changed. Open one failing source in Sources, compare the live response with tests/fixtures/sources, and fix the adapter.`, { platform: g.platform, code: g.code, count: g.n });
      }
    }
  });

  await safely(add, async () => {
    // PO-11: "{Company} · {label} has failed {n} days in a row ({code})", linking to that source.
    const failing = await prisma.companySource.findMany({
      where: { consecutiveFailures: { gte: 3 }, status: { not: "INACTIVE" }, adminPausedAt: null },
      orderBy: { consecutiveFailures: "desc" }, take: 10,
      select: { id: true, label: true, consecutiveFailures: true, lastErrorCode: true, company: { select: { name: true } } },
    });
    for (const f of failing) {
      const name = f.label ? `${f.company.name} · ${f.label}` : f.company.name;
      add(`source_failing:${f.id}`, "medium", `${name} has failed ${f.consecutiveFailures} days in a row (${f.lastErrorCode ?? "unknown"}).`,
        "Open this source in Sources: the error's meaning and fix, its last checks and the run are there.", { sourceId: f.id, code: f.lastErrorCode, days: f.consecutiveFailures });
    }
  });

  await safely(add, async () => {
    const oldest = await prisma.workItem.findFirst({ where: { status: "QUEUED", runAfter: { lte: now } }, orderBy: { createdAt: "asc" }, select: { createdAt: true, type: true } });
    if (oldest && now.getTime() - oldest.createdAt.getTime() > 15 * 60_000) {
      add("queue_backlog", "medium", `The oldest ready item (${oldest.type}) has waited ${Math.round((now.getTime() - oldest.createdAt.getTime()) / 60000)} minutes.`, "Check the worker heartbeat; if it is healthy, raise WORKER_CONCURRENCY or look for a handler that hangs in the Work queue tab.");
    }
  });

  await safely(add, async () => {
    const agg = await prisma.aiCall.aggregate({ where: { createdAt: { gte: dayStart } }, _sum: { costMicros: true } });
    const spent = (agg?._sum?.costMicros ?? 0) / 10_000;
    const ceiling = budgetSettings().globalCents;
    if (spent > ceiling * 0.8) add("ai_spend_near_ceiling", "medium", `AI spend today is ${Math.round(spent)}¢ of the ${ceiling}¢ ceiling; background AI work has stopped.`, "Open AI calls & cost to see top users and features; raise AI_GLOBAL_DAILY_BUDGET_CENTS only if the spend is expected.");
    const calls = await prisma.aiCall.groupBy({ by: ["outcome"], where: { createdAt: { gte: since24h } }, _count: { _all: true } });
    const count = (o) => calls.find((c) => c.outcome === o)?._count._all ?? 0;
    const total = calls.reduce((n, c) => n + c._count._all, 0);
    const failed = count("infrastructure") + count("invalid_output");
    if (total >= 5 && failed / total > 0.2) add("ai_failures", failed / total > 0.5 ? "high" : "medium", `${failed} of ${total} AI calls failed in the last 24 hours.`, "Open AI calls & cost; check the API key, quota and the Anthropic status page.", { failed, total });
  });

  await safely(add, async () => {
    const groups = await prisma.logEntry.groupBy({ by: ["level"], where: { lastSeenAt: { gte: since24h }, resolvedAt: null }, _count: { _all: true } });
    const entries = (level) => groups.find((g) => g.level === level)?._count._all ?? 0;
    if (entries("CRITICAL") > 0) add("critical_logged", "high", `${entries("CRITICAL")} unresolved critical error type(s) in the last 24 hours.`, "Open the Errors tab, fix the cause, then mark each resolved.");
    if (entries("ERROR") > 0) add("errors_logged", entries("ERROR") > 10 ? "high" : "medium", `${entries("ERROR")} unresolved error type(s) in the last 24 hours.`, "Open the Errors tab; each row shows its count and first/last seen.");
  });

  await safely(add, async () => {
    const admins = await prisma.user.count({ where: { role: "ADMIN", status: "ACTIVE" } });
    if (admins === 0) add("no_active_admin", "medium", "No active administrator account exists.", "Add your address to ADMIN_EMAILS and register with it; it is promoted at verification.");
  });

  return findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

/** Variables shown in the Infrastructure tab: names and presence only, never values. */
const ENV_CATALOGUE = [
  { name: "DATABASE_URL", scope: "all", required: true },
  { name: "SESSION_SECRET", scope: "all", required: true },
  { name: "EMAIL_TOKEN_SECRET", scope: "all", required: true },
  { name: "BASE_URL", scope: "all", required: true },
  { name: "ADMIN_EMAILS", scope: "all", required: false },
  { name: "ANTHROPIC_API_KEY", scope: "all", required: false },
  { name: "USAJOBS_API_KEY", scope: "all", required: false },
  { name: "USAJOBS_USER_AGENT_EMAIL", scope: "all", required: false },
  { name: "SMTP_HOST", scope: "production", required: false },
  { name: "SMTP_USER", scope: "production", required: false, alternative: "SMTP_USERNAME" },
  { name: "SMTP_PASS", scope: "production", required: false, alternative: "SMTP_PASSWORD" },
  { name: "SMTP_FROM", scope: "production", required: false },
  { name: "WORKER_CONCURRENCY", scope: "worker", required: false },
  { name: "AI_MOCK", scope: "local-only", required: false },
  { name: "DEV_EMAIL_LINKS", scope: "local-only", required: false },
  { name: "SOURCE_FETCH_ALLOWLIST", scope: "local-only", required: false },
  { name: "TEST_DATABASE_URL", scope: "local-only", required: false },
];

/** @returns {Array<{name:string, scope:string, required:boolean, set:boolean, alternative?:string}>} */
export function getEnvironmentChecks() {
  return ENV_CATALOGUE.map((v) => ({
    name: v.name, scope: v.scope, required: v.required,
    set: isSet(v.name) || (v.alternative ? isSet(v.alternative) : false),
    ...(v.alternative ? { alternative: v.alternative } : {}),
  }));
}
