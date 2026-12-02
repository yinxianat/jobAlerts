"use client";
/**
 * Admin → Infrastructure: env completeness (never values), SMTP, USAJOBS
 * key, Anthropic reachability, DB latency, migrations, build version, plus
 * the diagnostics findings. Shapes vary, so everything renders as text.
 */
import { useCallback } from "react";
import { ErrorState, Skeleton, Badge } from "@/components/ui/Misc.js";
import { KeyValues, SeverityLane, text } from "../parts.js";
import { pickList, Section, useAdminData, useRegister } from "../useAdminData.js";

const okTone = (ok) => (ok === true ? "success" : ok === false ? "danger" : "neutral");

/**
 * GET /api/admin/infrastructure → {environment:[{name, scope, required, set}], database:{ok, latencyMs},
 * migrations:{applied, latest, pending[]}, worker:{state, ageMs, version}, smtp, ai, usajobs, build, nodeEnv, railway}.
 * Unknown keys still render as text.
 */
function Checks({ data }) {
  const env = Array.isArray(data?.environment) ? data.environment : [];
  const rest = Object.entries(data || {}).filter(([k]) => k !== "environment");
  return (
    <div className="space-y-4">
      {rest.map(([k, v]) => {
        const ok = v && typeof v === "object" ? (typeof v.ok === "boolean" ? v.ok : v.state ? v.state === "ok" : Array.isArray(v.pending) ? v.pending.length === 0 : null) : null;
        return (
          <div key={k} className="rounded-md border border-border bg-surface p-3">
            <p className="mb-1 flex items-center gap-2 font-semibold">
              {k}
              {ok != null ? <Badge tone={okTone(ok)}>{ok ? "OK" : "Problem"}</Badge> : null}
            </p>
            {v && typeof v === "object" && !Array.isArray(v) ? <KeyValues data={v} /> : <p className="text-[14px] break-anywhere">{text(v)}</p>}
          </div>
        );
      })}
      {env.length ? (
        <div className="rounded-md border border-border bg-surface p-3">
          <p className="mb-2 font-semibold">Environment variables (set or not, never values)</p>
          <ul className="grid gap-1 text-[14px] sm:grid-cols-2">
            {env.map((e) => (
              <li key={e.name} className="flex flex-wrap items-center gap-2">
                <Badge tone={e.set ? "success" : e.required ? "danger" : "muted"}>{e.set ? "set" : e.required ? "missing" : "not set"}</Badge>
                <code className="break-anywhere">{e.name}</code>
                {e.scope ? <span className="text-muted">{text(e.scope)}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export default function Infrastructure({ registerRefresh }) {
  const infra = useAdminData("/api/admin/infrastructure");
  const diag = useAdminData("/api/admin/diagnostics");
  const refreshInfra = infra.refresh;
  const refreshDiag = diag.refresh;
  // Stable, so registering it doesn't re-render the portal on every render.
  const refreshBoth = useCallback(() => {
    refreshInfra();
    refreshDiag();
  }, [refreshInfra, refreshDiag]);
  useRegister(registerRefresh, refreshBoth, infra.updatedAt);
  const findings = pickList(diag.data, ["findings", "items"]);
  return (
    <div>
      <Section title="Services and configuration">
        {infra.status === "loading" ? <Skeleton lines={6} /> : !infra.data ? <ErrorState title="Couldn't load infrastructure." error={infra.error} onRetry={infra.refresh} /> : <Checks data={infra.data} />}
      </Section>
      <Section title="Diagnostics">
        {diag.status === "loading" ? (
          <Skeleton lines={3} />
        ) : !diag.data ? (
          <ErrorState title="Couldn't load diagnostics." error={diag.error} onRetry={diag.refresh} />
        ) : (
          <div className="space-y-3">
            <SeverityLane severity="high" findings={findings.filter((f) => f.severity === "high")} defaultOpen />
            <SeverityLane severity="medium" findings={findings.filter((f) => f.severity === "medium")} defaultOpen />
            <SeverityLane severity="low" findings={findings.filter((f) => f.severity !== "high" && f.severity !== "medium")} defaultOpen={false} />
          </div>
        )}
      </Section>
    </div>
  );
}
