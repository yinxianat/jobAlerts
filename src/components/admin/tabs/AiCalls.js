"use client";
/**
 * Admin → AI & cost: today's spend (with the generic-page sub-ceiling, V1-24), spend per
 * feature today (research gather/extract split, `spendByFeature`), the last 24 h by
 * feature/model/outcome, and recent calls. Text only.
 */
import { formatCents } from "#lib/client/format.js";
import { ErrorState, Skeleton } from "@/components/ui/Misc.js";
import { DataTable, KeyValues, StatusText, text } from "../parts.js";
import { pickList, Section, useAdminData, useRegister } from "../useAdminData.js";

export default function AiCalls({ registerRefresh }) {
  const { status, data, error, refresh, updatedAt } = useAdminData("/api/admin/ai-calls");
  useRegister(registerRefresh, refresh, updatedAt);
  if (status === "loading") return <Skeleton lines={6} />;
  if (!data) return <ErrorState title="Couldn't load AI calls." error={error} onRetry={refresh} />;
  const calls = pickList(data, ["recent", "calls", "items"]);
  const groups = Array.isArray(data?.last24h) ? data.last24h : [];
  const today = data?.today;
  const byFeature = Array.isArray(data?.spendByFeature) ? data.spendByFeature : [];
  const cents = (v) => (Number.isFinite(v) ? formatCents(v) : "—");
  const summary = { backend: data?.backend, strongModel: data?.models?.strong, fastModel: data?.models?.fast };
  return (
    <div>
      <Section title="Today">
        <p className="tabular">
          {today ? `${formatCents(today.spentCents)} spent of the ${formatCents(today.globalCeilingCents)} daily ceiling` : "No spend data."}
        </p>
        {today && Number.isFinite(today.genericCeilingCents) ? (
          <p className="mt-1 text-[14px] text-muted tabular">
            Background careers-page reading (no job platform) may use up to {formatCents(today.genericCeilingCents)} of that.
          </p>
        ) : null}
        <div className="mt-2">
          <KeyValues data={summary} />
        </div>
      </Section>
      <Section title="Spend today by feature">
        <DataTable
          emptyText="No AI spend today."
          rows={byFeature}
          rowKey={(r) => r.feature}
          columns={[
            { key: "feature", label: "Feature" },
            { key: "calls", label: "Calls" },
            { key: "webSearches", label: "Web searches" },
            { key: "gatherCents", label: "Gather", render: (r) => cents(r.gatherCents) },
            { key: "extractCents", label: "Extract", render: (r) => cents(r.extractCents) },
            { key: "costCents", label: "Total", render: (r) => cents(r.costCents) },
          ]}
        />
      </Section>
      <Section title="Last 24 hours by feature, model and outcome">
        <DataTable
          emptyText="No AI calls in the last 24 hours."
          rows={groups}
          rowKey={(g) => `${g.feature}:${g.model}:${g.outcome}`}
          columns={[
            { key: "feature", label: "Feature" },
            { key: "model", label: "Model" },
            { key: "outcome", label: "Outcome", render: (g) => <StatusText value={g.outcome} /> },
            { key: "calls", label: "Calls" },
            { key: "tokens", label: "Tokens in/out (cached)", render: (g) => `${text(g.inputTokens)} / ${text(g.outputTokens)} (${text(g.cacheReadTokens)})` },
            { key: "costCents", label: "Cost", render: (g) => formatCents(g.costCents) },
            { key: "avgLatencyMs", label: "Avg ms" },
          ]}
        />
      </Section>
      <Section title="Recent calls">
        <DataTable
          emptyText="No AI calls yet. AI features start in a later phase."
          rows={calls}
          minWidth={820}
          columns={[
            { key: "createdAt", label: "When" },
            { key: "feature", label: "Feature" },
            { key: "model", label: "Model" },
            { key: "outcome", label: "Outcome", render: (c) => <StatusText value={c.outcome} /> },
            { key: "tokens", label: "Tokens in/out", render: (c) => `${text(c.inputTokens)} / ${text(c.outputTokens)}` },
            { key: "cost", label: "Cost", render: (c) => (Number.isFinite(c.costMicros) ? formatCents(c.costMicros / 10000) : text(c.costCents != null ? formatCents(c.costCents) : null)) },
            { key: "latencyMs", label: "ms" },
            { key: "user", label: "User", render: (c) => text(c.username || c.userEmail || c.userId) },
          ]}
        />
      </Section>
    </div>
  );
}
