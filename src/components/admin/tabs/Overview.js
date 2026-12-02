"use client";
/**
 * Admin Overview (plan §21): one GET /api/admin/overview; each part renders
 * its own error when it failed on the server. Every stat card drills down.
 */
import { ErrorState, Skeleton } from "@/components/ui/Misc.js";
import { formatCents } from "#lib/client/format.js";
import { HealthHeadline, SeverityLane, StatCard } from "../parts.js";
import { failed, PartError, Section, useAdminData, useRegister } from "../useAdminData.js";

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

function ageText(seconds) {
  const s = num(seconds);
  if (s == null) return null;
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 3600)} h`;
}

export default function Overview({ go, registerRefresh }) {
  const { status, data, error, refresh, updatedAt } = useAdminData("/api/admin/overview", { refreshMs: 60000 });
  useRegister(registerRefresh, refresh, updatedAt);
  if (status === "loading") return <Skeleton lines={6} height={20} />;
  if (!data) return <ErrorState title="Couldn't load the overview." error={error} onRetry={refresh} />;
  const o = data;
  const findingsFailed = !Array.isArray(o.findings) && failed(o.findings);
  const findings = Array.isArray(o.findings) ? o.findings : Array.isArray(o.findings?.findings) ? o.findings.findings : [];
  const todayPart = failed(o.todayRun) ? null : o.todayRun;
  // todayRun = {localDate, localTime, run|null}; run is today's scheduled CheckRun.
  const run = todayPart ? todayPart.run ?? (todayPart.status ? todayPart : null) : null;
  const worker = failed(o.worker) ? null : o.worker;
  const queue = failed(o.queue) ? null : o.queue;
  const aiPart = failed(o.aiCalls ?? o.ai) ? null : o.aiCalls ?? o.ai;
  const ai = aiPart ? aiPart.today ?? aiPart : null;
  const errors = failed(o.logs ?? o.errors) ? null : o.logs ?? o.errors;
  const users = failed(o.users) ? null : o.users;

  const queueTotal = Array.isArray(queue) ? queue.reduce((a, g) => a + (num(g.active ?? g.count) || 0), 0) : queue ? num(queue.total) : null;
  const workerAgeS = worker ? (num(worker.ageMs) != null ? worker.ageMs / 1000 : num(worker.ageSeconds)) : null;
  const heartbeat = worker ? (worker.state === "never_seen" ? "never seen" : ageText(workerAgeS)) : null;
  const openErrors = errors ? num(errors.open) ?? (Array.isArray(errors.entries) ? errors.entries.length : null) : null;
  const spend = ai ? num(ai.spentCents ?? ai.spendTodayCents ?? ai.usedCents) : null;
  const ceiling = ai ? num(ai.globalCeilingCents) : null;
  const critical = Array.isArray(errors?.entries) ? errors.entries.filter((e) => e.level === "CRITICAL").length : num(errors?.critical);

  return (
    <div>
      {findingsFailed ? <PartError onRetry={refresh} /> : <HealthHeadline findings={findings} onJump={() => document.getElementById("lanes")?.scrollIntoView({ behavior: "smooth" })} />}
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        <StatCard
          label="Today's run"
          value={todayPart ? (run ? run.status : "not started") : "unavailable"}
          sub={run ? [num(run.sourcesOk) != null ? `${run.sourcesOk} OK` : null, num(run.sourcesFailed) ? `${run.sourcesFailed} failed` : null, num(run.sourcesSuspicious) ? `${run.sourcesSuspicious} suspicious` : null].filter(Boolean).join(" · ") : null}
          tone={run && num(run.sourcesFailed) ? "warning" : null}
          onClick={() => go("check-runs", run?.id ? { run: run.id } : {})}
        />
        <StatCard label="Worker heartbeat" value={heartbeat ?? (worker ? "—" : "unavailable")} sub={worker ? [worker.state, worker.version].filter(Boolean).join(" · ") : null} tone={worker && worker.state !== "ok" ? "danger" : null} onClick={() => go("infrastructure")} />
        <StatCard label="Active work items" value={queueTotal ?? "unavailable"} sub={Array.isArray(queue) && queue.length ? queue.map((g) => `${g.type} ${g.active ?? g.count}`).slice(0, 3).join(" · ") : null} onClick={() => go("work")} />
        <StatCard label="AI spend today" value={spend != null ? formatCents(spend) : "unavailable"} sub={ceiling != null ? `of ${formatCents(ceiling)} ceiling` : null} tone={spend != null && ceiling ? (spend / ceiling > 0.8 ? "warning" : null) : null} onClick={() => go("ai")} />
        <StatCard label="Open errors" value={openErrors ?? "unavailable"} sub={critical ? `${critical} critical` : null} tone={critical ? "danger" : null} onClick={() => go("errors")} />
        <StatCard label="Sources" value="Open" sub="Status, failures and watchers" onClick={() => go("sources")} />
        <StatCard label="New users this week" value={users ? num(users.lastWeek ?? users.newThisWeek) ?? "—" : "unavailable"} sub={users && num(users.total) != null ? `${users.total} total` : null} onClick={() => go("users")} />
      </div>
      <Section title="Findings" id="lanes">
        {findingsFailed ? (
          <PartError onRetry={refresh} />
        ) : (
          <div className="space-y-3">
            <SeverityLane severity="high" findings={findings.filter((f) => f.severity === "high")} defaultOpen onOpen={go} />
            <SeverityLane severity="medium" findings={findings.filter((f) => f.severity === "medium")} defaultOpen={false} onOpen={go} />
            <SeverityLane severity="low" findings={findings.filter((f) => f.severity !== "high" && f.severity !== "medium")} defaultOpen={false} onOpen={go} />
          </div>
        )}
      </Section>
    </div>
  );
}
