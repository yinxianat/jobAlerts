"use client";
/**
 * Admin → Errors: LogEntry list (resolved hidden unless asked, never
 * deleted). Every field renders as plain text (Brief v1 change 37).
 */
import { useState } from "react";
import { api } from "#lib/client/api.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { Toggle } from "@/components/ui/Field.js";
import { Badge, ErrorState, Skeleton } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import { text } from "../parts.js";
import { pickList, useAdminData, useRegister } from "../useAdminData.js";

const LEVEL_TONE = { CRITICAL: "danger", ERROR: "danger", WARN: "warning", WARNING: "warning", INFO: "muted" };

export default function Errors({ registerRefresh }) {
  const [includeResolved, setIncludeResolved] = useState(false);
  const { status, data, error, refresh, updatedAt } = useAdminData(`/api/admin/logs?includeResolved=${includeResolved ? 1 : 0}`);
  useRegister(registerRefresh, refresh, updatedAt);
  const { toast } = useToast();
  const [open, setOpen] = useState(null);
  const [actionError, setActionError] = useState(null);
  const entries = pickList(data, ["entries", "logs", "items"]);

  async function resolve(e) {
    setActionError(null);
    try {
      await api(`/api/admin/logs/${encodeURIComponent(e.id)}/resolve`, { method: "POST", body: {} });
      toast({ message: "Marked resolved. It comes back if it happens again." });
      refresh();
    } catch (err) {
      setActionError({ err, retry: () => resolve(e) });
    }
  }

  return (
    <div>
      <Toggle label="Show resolved" checked={includeResolved} onChange={setIncludeResolved} className="mb-3 max-w-[360px]" />
      {actionError ? <ErrorAlert error={actionError.err} context="admin" onRetry={actionError.retry} onDismiss={() => setActionError(null)} className="mb-3" /> : null}
      {status === "loading" && !data ? (
        <Skeleton lines={6} />
      ) : !data ? (
        <ErrorState title="Couldn't load errors." error={error} onRetry={refresh} />
      ) : entries.length === 0 ? (
        <p className="py-6 text-center text-muted">No open errors.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border bg-surface">
          {entries.map((e) => (
            <li key={e.id} className="p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <button type="button" className="min-h-[44px] min-w-0 flex-1 text-left" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone={LEVEL_TONE[e.level] || "neutral"}>{text(e.level)}</Badge>
                    <span className="font-semibold break-anywhere">{text(e.message)}</span>
                  </span>
                  <span className="mt-1 block text-[13px] text-muted">
                    {text(e.source)} · seen {text(e.count ?? 1)}× · first {text(e.firstSeenAt || e.createdAt)} · last {text(e.lastSeenAt)}
                    {e.resolvedAt ? ` · resolved ${text(e.resolvedAt)}` : ""}
                  </span>
                </button>
                {!e.resolvedAt ? (
                  <Button variant="secondary" onClick={() => resolve(e)}>
                    Resolve
                  </Button>
                ) : null}
              </div>
              {open === e.id ? (
                <pre className="mt-2 max-h-[320px] overflow-auto rounded-sm bg-surface-2 p-3 text-[13px] whitespace-pre-wrap break-anywhere">
                  {[e.detail ? `Latest: ${text(e.detail)}` : null, e.firstDetail ? `First: ${text(e.firstDetail)}` : null, e.stack ? String(e.stack) : null].filter(Boolean).join("\n\n") || "No more detail."}
                </pre>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
