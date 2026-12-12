"use client";
/**
 * Admin → Sources (plan §21, R2-12, R2-13): every source with status, last
 * OK, failures and watchers; search by company; filters; Retry, Pause/Resume
 * (global admin pause) and Open. A row opens the source detail that answers
 * "why did Acme fail?": the error code with its meaning and fix (adminHint),
 * the redacted error detail, the HTTP status, the last 5 checks and a link to
 * each check's run.
 */
import { useEffect, useMemo, useState } from "react";
import { api, isMissingRoute } from "#lib/client/api.js";
import { useNow } from "#lib/client/hooks.js";
import { formatCheckedAt, safeHref } from "#lib/client/format.js";
import { PLATFORM_LABEL, SOURCE_STATUS } from "#lib/client/status.js";
import { SOURCE_ERRORS } from "#lib/sources/errors.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { SelectField, TextField } from "@/components/ui/Field.js";
import { Badge, ErrorState, Skeleton } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import { SourceStatusChip } from "@/components/Chips.js";
import { DataTable, StatusText, text } from "../parts.js";
import { pickList, Section, useAdminData, useRegister } from "../useAdminData.js";

/** The admin meaning-and-fix for a source error code (server hint first, then the shared catalogue). */
export function adminHintFor(code, serverHint) {
  if (typeof serverHint === "string" && serverHint) return serverHint;
  const entry = code ? SOURCE_ERRORS[code] : null;
  return entry?.adminHint || null;
}

const companyName = (s) => s?.companyName || s?.company?.name || "";
const isPaused = (s) => Boolean(s?.adminPausedAt || s?.adminPaused);

function usePauseAction(onDone) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  async function toggle(s) {
    const paused = !isPaused(s);
    setBusy(s.id);
    setError(null);
    try {
      await api(`/api/admin/sources/${encodeURIComponent(s.id)}`, { method: "PATCH", body: { paused } });
      toast({ message: paused ? `Paused checks of ${companyName(s) || "this source"} for everyone.` : `Resumed checks of ${companyName(s) || "this source"}.` });
      onDone?.();
    } catch (err) {
      setError({ err, retry: () => toggle(s) });
    } finally {
      setBusy(null);
    }
  }
  return { toggle, busy, error, clearError: () => setError(null) };
}

function useRetryAction(onDone) {
  const { toast } = useToast();
  const [error, setError] = useState(null);
  async function retry(s) {
    setError(null);
    try {
      await api(`/api/sources/${encodeURIComponent(s.id)}/retry`, { method: "POST", body: {} });
      toast({ message: "Retry queued." });
      onDone?.();
    } catch (err) {
      setError({ err, retry: () => retry(s) });
    }
  }
  return { retry, error, clearError: () => setError(null) };
}

function SourceDetail({ id, fallback, go, onBack }) {
  const now = useNow();
  const { status, data, error, refresh } = useAdminData(`/api/admin/sources/${encodeURIComponent(id)}`);
  const pause = usePauseAction(refresh);
  const retry = useRetryAction(refresh);
  // Until the server has GET /api/admin/sources/:id (404, or 405 while only PATCH exists), show the list row.
  const missing = status === "error" && (isMissingRoute(error) || error?.status === 405);
  if (status === "loading") return <Skeleton lines={6} />;
  if (!data && !(missing && fallback)) return <ErrorState title="Couldn't load this source." error={error} onRetry={refresh} />;
  const s = data?.source || (data && !data.checks ? data : null) || fallback || {};
  const checks = pickList(data, ["checks", "recentChecks", "lastChecks"]).slice(0, 5);
  const hint = adminHintFor(s.lastErrorCode, s.adminHint);
  const href = safeHref(s.url);
  const paused = isPaused(s);
  return (
    <div>
      <Button variant="text" icon="chevronLeft" onClick={onBack}>
        All sources
      </Button>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[22px] font-semibold break-anywhere">
            {companyName(s) || "Source"}
            {s.label ? ` · ${s.label}` : ""}
          </h2>
          <p className="text-muted break-anywhere">
            {PLATFORM_LABEL[s.platform] || text(s.platform)}
            {s.platformKey ? ` · ${s.platformKey}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SourceStatusChip status={paused ? "ADMIN_PAUSED" : s.status} />
          <Button variant="secondary" onClick={() => retry.retry(s)} disabled={paused}>
            Retry
          </Button>
          <Button variant="secondary" onClick={() => pause.toggle(s)} loading={pause.busy === s.id}>
            {paused ? "Resume source" : "Pause source"}
          </Button>
          {href ? (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-h-[44px] items-center px-2 font-semibold">
              Open ↗
            </a>
          ) : null}
        </div>
      </div>
      {pause.error ? <ErrorAlert error={pause.error.err} context="admin" onRetry={pause.error.retry} onDismiss={pause.clearError} className="mt-3" /> : null}
      {retry.error ? <ErrorAlert error={retry.error.err} context="source_retry" onRetry={retry.error.retry} onDismiss={retry.clearError} className="mt-3" /> : null}

      <Section title="Why it failed">
        {s.lastErrorCode ? (
          <div className="rounded-md border border-border bg-surface p-4">
            <p className="flex flex-wrap items-center gap-2">
              <Badge tone="warning">{s.lastErrorCode}</Badge>
              {s.httpStatus != null || s.lastHttpStatus != null ? <span className="text-muted">HTTP {text(s.httpStatus ?? s.lastHttpStatus)}</span> : null}
              {Number.isFinite(s.consecutiveFailures) ? <span className="text-muted">{s.consecutiveFailures} failed {s.consecutiveFailures === 1 ? "check" : "checks"} in a row</span> : null}
            </p>
            <p className="mt-2 rounded-sm bg-accent-soft px-3 py-2 text-[14px] break-anywhere">
              <strong>Meaning and fix:</strong> {hint || "No hint for this code. Open the latest run and compare the live response with tests/fixtures/sources."}
            </p>
            {s.lastErrorDetail ? (
              <p className="mt-2 text-[14px] break-anywhere">
                <strong>Detail:</strong> {text(s.lastErrorDetail)}
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-muted">No error recorded. The latest check didn&apos;t fail.</p>
        )}
        <dl className="mt-3 grid gap-x-4 gap-y-1 text-[14px] sm:grid-cols-[180px_1fr]">
          <dt className="text-muted">Last checked</dt>
          <dd>{s.lastCheckedAt ? formatCheckedAt(s.lastCheckedAt, now, { todayWord: true }) : "never"}</dd>
          <dt className="text-muted">Last OK</dt>
          <dd>{s.lastOkAt ? formatCheckedAt(s.lastOkAt, now, { todayWord: true }) : "never"}</dd>
          <dt className="text-muted">Watchers</dt>
          <dd>{s.activeWatchers != null ? `${s.activeWatchers} active / ${text(s.watchers)}` : text(s.watchers)}</dd>
          {paused ? (
            <>
              <dt className="text-muted">Paused by admin</dt>
              <dd>{text(s.adminPausedAt)}</dd>
            </>
          ) : null}
        </dl>
      </Section>

      <Section title="Last 5 checks">
        {missing ? (
          <p className="text-muted">The check history isn&apos;t available from the server yet. Open Check runs to see each run.</p>
        ) : (
          <DataTable
            emptyText="No checks recorded yet."
            rows={checks}
            minWidth={720}
            columns={[
              { key: "createdAt", label: "When", render: (c) => (c.createdAt ? formatCheckedAt(c.createdAt, now, { todayWord: true }) : "—") },
              { key: "outcome", label: "Outcome", render: (c) => <StatusText value={c.outcome} /> },
              { key: "errorCode", label: "Code" },
              { key: "httpStatus", label: "HTTP" },
              { key: "jobCount", label: "Jobs" },
              { key: "complete", label: "Complete" },
              { key: "durationMs", label: "ms" },
              {
                key: "run",
                label: "Run",
                render: (c) =>
                  c.runId || c.run?.id ? (
                    <Button variant="text" onClick={() => go?.("check-runs", { run: c.runId || c.run.id })}>
                      Open run
                    </Button>
                  ) : (
                    "—"
                  ),
              },
            ]}
          />
        )}
      </Section>
    </div>
  );
}

export default function Sources({ registerRefresh, params = {}, go }) {
  const now = useNow();
  const [st, setSt] = useState("");
  const [pf, setPf] = useState("");
  const [q, setQ] = useState(params.q || "");
  // The list holds at most 500 sources (failing first), so a search must go to the server, or a healthy
  // source past the first 500 can never be found (fix 2026-12-10). The local filter below keeps typing instant.
  const [serverQ, setServerQ] = useState((params.q || "").trim());
  useEffect(() => {
    const t = setTimeout(() => setServerQ(q.trim().slice(0, 100)), 300);
    return () => clearTimeout(t);
  }, [q]);
  const { status, data, error, refresh, updatedAt } = useAdminData(`/api/admin/sources${serverQ ? `?q=${encodeURIComponent(serverQ)}` : ""}`);
  useRegister(registerRefresh, refresh, updatedAt);
  const [openId, setOpenId] = useState(params.source || null);
  const pause = usePauseAction(refresh);
  const retry = useRetryAction(refresh);
  const all = useMemo(() => pickList(data, ["sources", "items"]), [data]);
  const needle = q.trim().toLowerCase();
  const rows = all.filter(
    (s) =>
      (!st || (st === "ADMIN_PAUSED" ? isPaused(s) : s.status === st)) &&
      (!pf || s.platform === pf) &&
      (!needle || `${companyName(s)} ${s.label || ""} ${s.platformKey || ""}`.toLowerCase().includes(needle))
  );

  if (openId) {
    return (
      <SourceDetail
        id={openId}
        fallback={all.find((s) => s.id === openId)}
        go={go}
        onBack={() => {
          setOpenId(null);
          window.history.replaceState(window.history.state, "", "/admin?tab=sources");
          refresh();
        }}
      />
    );
  }
  if (status === "loading") return <Skeleton lines={6} />;
  if (!data) return <ErrorState title="Couldn't load sources." error={error} onRetry={refresh} />;
  const statusOpts = [
    { value: "", label: "Any status" },
    ...Object.entries(SOURCE_STATUS)
      .filter(([k]) => !["CHECKING", "PAUSED", "COULDNT_CHECK"].includes(k))
      .map(([value, v]) => ({ value, label: v.label })),
  ];
  return (
    <div>
      <div className="mb-3 grid gap-3 sm:grid-cols-3 lg:max-w-[820px]">
        <TextField label="Search by company" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Acme" />
        <SelectField label="Status" options={statusOpts} value={st} onChange={(e) => setSt(e.target.value)} />
        <SelectField label="Platform" options={[{ value: "", label: "Any platform" }, ...Object.entries(PLATFORM_LABEL).map(([value, label]) => ({ value, label }))]} value={pf} onChange={(e) => setPf(e.target.value)} />
      </div>
      {retry.error ? <ErrorAlert error={retry.error.err} context="source_retry" onRetry={retry.error.retry} onDismiss={retry.clearError} className="mb-3" /> : null}
      {pause.error ? <ErrorAlert error={pause.error.err} context="admin" onRetry={pause.error.retry} onDismiss={pause.clearError} className="mb-3" /> : null}
      <DataTable
        emptyText={needle ? `No sources match "${q.trim()}".` : "No sources match."}
        rows={rows}
        minWidth={980}
        onRowClick={(s) => {
          setOpenId(s.id);
          window.history.replaceState(window.history.state, "", `/admin?tab=sources&source=${encodeURIComponent(s.id)}`);
        }}
        columns={[
          { key: "company", label: "Company", render: (s) => text([companyName(s), s.label].filter(Boolean).join(" · ")) },
          { key: "platform", label: "Platform", render: (s) => PLATFORM_LABEL[s.platform] || text(s.platform) },
          { key: "status", label: "Status", render: (s) => <SourceStatusChip status={isPaused(s) ? "ADMIN_PAUSED" : s.status} /> },
          { key: "lastOkAt", label: "Last OK", render: (s) => (s.lastOkAt ? formatCheckedAt(s.lastOkAt, now, { todayWord: true }) : "never") },
          { key: "consecutiveFailures", label: "Failures" },
          { key: "lastErrorCode", label: "Code" },
          { key: "watchers", label: "Watchers", render: (s) => (s.activeWatchers != null ? `${s.activeWatchers} active / ${text(s.watchers)}` : text(s.watchers)) },
          {
            key: "actions",
            label: "Actions",
            render: (s) => (
              // Buttons inside a clickable row must not open the detail.
              <span className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} role="presentation">
                <Button variant="text" onClick={() => retry.retry(s)} disabled={isPaused(s)}>
                  Retry
                </Button>
                <Button variant="text" onClick={() => pause.toggle(s)} loading={pause.busy === s.id}>
                  {isPaused(s) ? "Resume" : "Pause"}
                </Button>
                {safeHref(s.url) ? (
                  <a href={safeHref(s.url)} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-h-[44px] items-center px-2 font-semibold">
                    Open ↗
                  </a>
                ) : null}
              </span>
            ),
          },
        ]}
      />
    </div>
  );
}
