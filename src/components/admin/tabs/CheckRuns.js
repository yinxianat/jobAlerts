"use client";
/**
 * Admin → Check runs: runs list → per-source results (R2-12, R2-13): search
 * by company, the code's meaning and fix, a link from each row to that
 * source in Sources, and "Re-run failed" (POST
 * /api/admin/check-runs/:id/rerun-failed, a new MANUAL run of the FAILED and
 * SUSPICIOUS sources; admin-paused ones are left out).
 */
import { useState } from "react";
import { api } from "#lib/client/api.js";
import { formatCheckedAt } from "#lib/client/format.js";
import { useNow } from "#lib/client/hooks.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextField } from "@/components/ui/Field.js";
import { ErrorState, Skeleton } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import { DataTable, KeyValues, StatusText, text } from "../parts.js";
import { pickList, Section, useAdminData, useRegister } from "../useAdminData.js";
import { adminHintFor } from "./Sources.js";

function RunDetail({ id, onBack, go, onOpenRun }) {
  const { status, data, error, refresh } = useAdminData(`/api/admin/check-runs/${encodeURIComponent(id)}`);
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [rerunning, setRerunning] = useState(false);
  const [rerunError, setRerunError] = useState(null);
  if (status === "loading") return <Skeleton lines={6} />;
  if (!data) return <ErrorState title="Couldn't load this run." error={error} onRetry={refresh} />;
  const run = data.run || data;
  const checks = pickList(data, ["checks", "results", "sources"]);
  const failedCount = checks.filter((c) => c.outcome === "FAILED" || c.outcome === "SUSPICIOUS").length;
  const needle = q.trim().toLowerCase();
  const rows = needle ? checks.filter((c) => `${c.company?.name || c.companyName || ""} ${c.source?.label || ""}`.toLowerCase().includes(needle)) : checks;

  async function rerunFailed() {
    setRerunning(true);
    setRerunError(null);
    try {
      const res = await api(`/api/admin/check-runs/${encodeURIComponent(run.id || id)}/rerun-failed`, { method: "POST", body: {} });
      const n = Number(res?.sources) || 0;
      const skipped = Number(res?.skippedPaused) || 0;
      const tail = skipped ? ` ${skipped} paused ${skipped === 1 ? "source was" : "sources were"} left out.` : "";
      if (res?.checkRunId) {
        toast({ message: `Re-running ${n} ${n === 1 ? "source" : "sources"}.${tail}`, action: { label: "Open run", onClick: () => onOpenRun(res.checkRunId) } });
      } else {
        toast({ message: `Nothing to re-run.${tail}` });
      }
    } catch (err) {
      setRerunError(err);
    } finally {
      setRerunning(false);
    }
  }

  return (
    <div>
      <Button variant="text" icon="chevronLeft" onClick={onBack}>
        All runs
      </Button>
      <Section
        title={`Run ${text(run.localDate)} · ${text(run.trigger)}`}
        actions={
          failedCount ? (
            <Button variant="secondary" icon="refresh" onClick={rerunFailed} loading={rerunning}>
              Re-run failed ({failedCount})
            </Button>
          ) : null
        }
      >
        {rerunError ? <ErrorAlert error={rerunError} context="admin" onRetry={rerunFailed} onDismiss={() => setRerunError(null)} className="mb-3" /> : null}
        <KeyValues data={run} omit={["checks", "results", "sources"]} />
      </Section>
      <Section title="Per-source results">
        <TextField className="mb-3 max-w-[320px]" label="Search by company" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Acme" />
        <DataTable
          emptyText={needle ? `No sources match "${q.trim()}".` : "No source results recorded."}
          rows={rows}
          minWidth={1100}
          onRowClick={(c) => (c.source?.id || c.sourceId) && go?.("sources", { source: c.source?.id || c.sourceId })}
          columns={[
            { key: "company", label: "Source", render: (c) => text([c.company?.name || c.companyName, c.source?.label].filter(Boolean).join(" · ") || c.source?.id || c.sourceId) },
            { key: "platform", label: "Platform", render: (c) => text(c.platform || c.source?.platform) },
            { key: "outcome", label: "Outcome", render: (c) => <StatusText value={c.outcome} /> },
            { key: "errorCode", label: "Code" },
            { key: "hint", label: "Meaning and fix", render: (c) => (c.errorCode ? text(adminHintFor(c.errorCode, c.adminHint) || "—") : "—") },
            { key: "errorDetail", label: "Detail", render: (c) => text(c.errorDetail ?? c.lastErrorDetail) },
            { key: "httpStatus", label: "HTTP" },
            { key: "durationMs", label: "ms" },
            { key: "jobCount", label: "Jobs" },
            { key: "complete", label: "Complete" },
            { key: "newCount", label: "New" },
            { key: "closedCount", label: "Closed" },
          ]}
        />
      </Section>
    </div>
  );
}

export default function CheckRuns({ registerRefresh, params = {}, go }) {
  const now = useNow();
  const [openId, setOpenId] = useState(params.run || null);
  const { status, data, error, refresh, updatedAt } = useAdminData("/api/admin/check-runs");
  useRegister(registerRefresh, refresh, updatedAt);
  if (openId) return <RunDetail key={openId} id={openId} go={go} onOpenRun={setOpenId} onBack={() => setOpenId(null)} />;
  if (status === "loading") return <Skeleton lines={6} />;
  if (!data) return <ErrorState title="Couldn't load check runs." error={error} onRetry={refresh} />;
  const runs = pickList(data, ["runs", "checkRuns", "items"]);
  return (
    <DataTable
      emptyText="No check runs yet."
      rows={runs}
      onRowClick={(r) => setOpenId(r.id)}
      columns={[
        { key: "localDate", label: "Date" },
        { key: "trigger", label: "Trigger" },
        { key: "status", label: "Status", render: (r) => <StatusText value={r.status} /> },
        { key: "startedAt", label: "Started", render: (r) => (r.startedAt ? formatCheckedAt(r.startedAt, now, { todayWord: true }) : "—") },
        { key: "sourcesTotal", label: "Sources" },
        { key: "sourcesOk", label: "OK" },
        { key: "sourcesFailed", label: "Failed" },
        { key: "sourcesSuspicious", label: "Suspicious" },
        { key: "newPostings", label: "New" },
      ]}
    />
  );
}
