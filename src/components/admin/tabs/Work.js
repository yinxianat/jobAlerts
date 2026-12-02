"use client";
/** Admin → Work queue: items by status/type, failures with codes; retry and cancel. */
import { useMemo, useState } from "react";
import { api } from "#lib/client/api.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { SelectField } from "@/components/ui/Field.js";
import { ErrorState, Skeleton } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import { DataTable, StatusText } from "../parts.js";
import { pickList, Section, useAdminData, useRegister } from "../useAdminData.js";

export default function Work({ registerRefresh }) {
  const { status, data, error, refresh, updatedAt } = useAdminData("/api/admin/work", { refreshMs: 15000 });
  useRegister(registerRefresh, refresh, updatedAt);
  const { toast } = useToast();
  const [st, setSt] = useState("");
  const [type, setType] = useState("");
  const [actionError, setActionError] = useState(null);
  const items = useMemo(() => pickList(data, ["items", "work", "workItems"]), [data]);
  const types = [...new Set(items.map((i) => i.type).filter(Boolean))].sort();
  const rows = items.filter((i) => (!st || i.status === st) && (!type || i.type === type));

  async function act(item, kind) {
    setActionError(null);
    try {
      await api(`/api/admin/work/${encodeURIComponent(item.id)}/${kind}`, { method: "POST", body: {} });
      toast({ message: kind === "retry" ? "Queued again." : "Cancelled." });
      refresh();
    } catch (err) {
      setActionError({ err, retry: () => act(item, kind) });
    }
  }

  if (status === "loading") return <Skeleton lines={6} />;
  if (!data) return <ErrorState title="Couldn't load the work queue." error={error} onRetry={refresh} />;
  const counts = Array.isArray(data?.counts) ? data.counts : [];
  const oldestMin = Number.isFinite(data?.oldestQueuedAgeMs) ? Math.round(data.oldestQueuedAgeMs / 60000) : null;
  return (
    <div>
      <Section title="Last 7 days">
        <p className="mb-2 text-[14px] text-muted">Oldest ready item waiting: {oldestMin == null ? "none" : `${oldestMin} min`}</p>
        <DataTable emptyText="No work items in the last 7 days." rows={counts} rowKey={(r) => `${r.status}:${r.type}`} minWidth={360} columns={[{ key: "type", label: "Type" }, { key: "status", label: "Status", render: (r) => <StatusText value={r.status} /> }, { key: "count", label: "Count" }]} />
      </Section>
      <div className="my-3 grid max-w-[520px] gap-3 sm:grid-cols-2">
        <SelectField label="Status" options={["", "QUEUED", "RUNNING", "DONE", "FAILED", "CANCELLED"].map((v) => ({ value: v, label: v || "Any status" }))} value={st} onChange={(e) => setSt(e.target.value)} />
        <SelectField label="Type" options={[{ value: "", label: "Any type" }, ...types.map((t) => ({ value: t, label: t }))]} value={type} onChange={(e) => setType(e.target.value)} />
      </div>
      {actionError ? <ErrorAlert error={actionError.err} context="admin" onRetry={actionError.retry} onDismiss={() => setActionError(null)} className="mb-3" /> : null}
      <DataTable
        emptyText="No work items match."
        rows={rows}
        minWidth={860}
        columns={[
          { key: "type", label: "Type" },
          { key: "status", label: "Status", render: (i) => <StatusText value={i.status} /> },
          { key: "attempts", label: "Attempts" },
          { key: "errorCode", label: "Error" },
          { key: "errorMessage", label: "Message" },
          { key: "createdAt", label: "Created" },
          { key: "finishedAt", label: "Finished" },
          {
            key: "actions",
            label: "Actions",
            render: (i) => (
              <span className="flex gap-1">
                {i.status === "FAILED" || i.status === "CANCELLED" ? (
                  <Button variant="text" onClick={() => act(i, "retry")}>
                    Retry
                  </Button>
                ) : null}
                {i.status === "QUEUED" || i.status === "RUNNING" ? (
                  <Button variant="danger-text" onClick={() => act(i, "cancel")}>
                    Cancel
                  </Button>
                ) : null}
              </span>
            ),
          },
        ]}
      />
    </div>
  );
}
