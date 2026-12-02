"use client";
/**
 * Admin UI pieces: health headline, stat cards (every card drills down,
 * Leeway rule 49c), severity lanes, findings, and a table that scrolls
 * inside its own wrapper. Everything renders as text (Brief v1 change 37).
 * Adapted from AhaReading src/components/admin/parts.js on 2026-11-27.
 */
import { useState } from "react";
import Icon from "@/components/ui/icons.js";
import { Badge } from "@/components/ui/Misc.js";
import { formatDateTime } from "#lib/client/format.js";

const SEV = {
  high: { label: "High: act now", border: "border-l-danger", tone: "danger" },
  medium: { label: "Medium: worth a look", border: "border-l-warning", tone: "warning" },
  low: { label: "Low: notes", border: "border-l-border", tone: "muted" },
};

/** Render any value as safe text. */
export function text(v) {
  if (v == null || v === "") return "—";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number") return Number.isFinite(v) ? v.toLocaleString("en-US") : "—";
  if (typeof v === "string") return /^\d{4}-\d{2}-\d{2}T/.test(v) ? formatDateTime(v) : v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/** @param {{findings:any[], onJump:() => void, unknown?:boolean}} props */
export function HealthHeadline({ findings, onJump, unknown }) {
  const high = findings.filter((f) => f.severity === "high");
  const medium = findings.filter((f) => f.severity === "medium");
  let border = "border-l-success";
  let title = "All systems normal";
  if (unknown) {
    border = "border-l-warning";
    title = "Health findings couldn't be loaded";
  } else if (high.length) {
    border = "border-l-danger";
    title = `Act now: ${high.length} high-severity ${high.length === 1 ? "finding" : "findings"}`;
  } else if (medium.length) {
    border = "border-l-warning";
    title = `Worth a look: ${medium.length} ${medium.length === 1 ? "finding" : "findings"}`;
  }
  const top = high[0] || medium[0];
  return (
    <button type="button" onClick={onJump} className={`w-full rounded-md border border-border border-l-4 ${border} bg-surface p-4 text-left shadow-1`}>
      <p className="text-[18px] font-semibold">{title}</p>
      {top ? <p className="mt-1 text-muted break-anywhere">{text(top.title || top.code)}</p> : null}
    </button>
  );
}

/** @param {{label:string, value:any, sub?:any, tone?:"danger"|"warning"|null, onClick:() => void}} props */
export function StatCard({ label, value, sub, tone, onClick }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-[96px] w-full min-w-0 flex-col rounded-md border border-border bg-surface p-3 text-left shadow-1 hover:border-accent/50">
      <span className="flex w-full items-center justify-between gap-2 text-[13px] text-muted">
        <span className="min-w-0 truncate">{label}</span>
        <Icon name="chevronRight" size={16} />
      </span>
      <span className={`mt-1 text-[24px] font-semibold tabular break-anywhere ${tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : ""}`}>{value ?? "—"}</span>
      {sub ? <span className="text-[13px] text-muted break-anywhere">{sub}</span> : null}
    </button>
  );
}

/**
 * Where a finding's "Open" button goes (R2-13): a failing source opens that
 * source; a platform-wide failure opens Sources filtered to it; a run finding
 * opens the run. `null` when there is nothing specific to open.
 * @param {any} finding
 * @returns {{tab:string, params:object, label:string}|null}
 */
export function findingTarget(finding) {
  const ev = finding?.evidence && typeof finding.evidence === "object" ? finding.evidence : {};
  if (ev.sourceId) return { tab: "sources", params: { source: ev.sourceId }, label: "Open source" };
  if (ev.runId || ev.checkRunId) return { tab: "check-runs", params: { run: ev.runId || ev.checkRunId }, label: "Open run" };
  if (ev.company) return { tab: "sources", params: { q: ev.company }, label: "Open sources" };
  if (ev.platform) return { tab: "sources", params: {}, label: "Open sources" };
  return null;
}

/** @param {{finding:any, onOpen?:(tab:string, params:object) => void}} props */
export function FindingRow({ finding, onOpen }) {
  const target = onOpen ? findingTarget(finding) : null;
  return (
    <li className="py-3">
      <p className="font-semibold break-anywhere">{text(finding.title || finding.code)}</p>
      {finding.detail ? <p className="mt-0.5 text-[15px] text-muted break-anywhere">{text(finding.detail)}</p> : null}
      <p className="mt-2 rounded-sm bg-accent-soft px-3 py-2 text-[14px] break-anywhere">
        <strong>Fix:</strong> {finding.remediation ? text(finding.remediation) : "No fix recorded. Report this finding as a bug."}
      </p>
      {target ? (
        <button type="button" onClick={() => onOpen(target.tab, target.params)} className="mt-2 inline-flex min-h-[44px] items-center gap-1 font-semibold text-accent">
          {target.label} <Icon name="chevronRight" size={16} />
        </button>
      ) : null}
    </li>
  );
}

/** @param {{severity:"high"|"medium"|"low", findings:any[], defaultOpen:boolean, onOpen?:(tab:string, params:object) => void}} props */
export function SeverityLane({ severity, findings, defaultOpen, onOpen }) {
  const [open, setOpen] = useState(defaultOpen);
  const meta = SEV[severity];
  return (
    <section className={`rounded-md border border-border border-l-4 ${meta.border} bg-surface`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-[52px] w-full items-center justify-between px-4 text-left">
        <span className="flex items-center gap-2 font-semibold">
          {meta.label} <Badge tone={meta.tone}>{findings.length}</Badge>
        </span>
        <Icon name="chevronDown" size={18} className={open ? "rotate-180" : ""} />
      </button>
      {open ? (
        <div className="border-t border-border px-4">
          {findings.length === 0 ? (
            <p className="py-3 text-muted">Nothing here.</p>
          ) : (
            <ul className="divide-y divide-border">
              {findings.map((f, i) => (
                <FindingRow key={`${f.code}-${i}`} finding={f} onOpen={onOpen} />
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}

/**
 * @param {{columns:Array<{key:string,label:string,render?:(row:any) => any}>, rows:any[], onRowClick?:(row:any) => void, emptyText:string, rowKey?:(row:any, i:number) => string, minWidth?:number}} props
 */
export function DataTable({ columns, rows, onRowClick, emptyText, rowKey = (r, i) => r.id || String(i), minWidth = 640 }) {
  if (!rows.length) return <p className="py-6 text-center text-muted">{emptyText}</p>;
  return (
    <div className="scroll-x rounded-md border border-border bg-surface">
      <table className="w-full text-left text-[14px]" style={{ minWidth }}>
        <thead className="bg-surface-2 text-[12px] tracking-[.02em] text-muted uppercase">
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r, i) => (
            <tr
              key={rowKey(r, i)}
              className={onRowClick ? "cursor-pointer hover:bg-surface-2" : ""}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={onRowClick ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onRowClick(r)) : undefined}
            >
              {columns.map((c) => (
                <td key={c.key} className="px-3 py-2 align-top break-anywhere">
                  {c.render ? c.render(r) : text(r[c.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Key/value list for unknown object shapes (Infrastructure, run detail). */
export function KeyValues({ data, omit = [] }) {
  const entries = Object.entries(data || {}).filter(([k]) => !omit.includes(k));
  if (!entries.length) return <p className="text-muted">Nothing to show.</p>;
  return (
    <dl className="grid gap-x-4 gap-y-1 text-[14px] sm:grid-cols-[220px_1fr]">
      {entries.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted break-anywhere">{k}</dt>
          <dd className="break-anywhere">{text(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

const OUTCOME_TONE = { OK: "success", DONE: "success", ok: "success", SUSPICIOUS: "warning", PARTIAL: "warning", SKIPPED: "muted", FAILED: "danger", RUNNING: "info", QUEUED: "neutral", CANCELLED: "muted" };
/** @param {{value:string}} props */
export function StatusText({ value }) {
  if (!value) return "—";
  return <Badge tone={OUTCOME_TONE[value] || "neutral"}>{String(value)}</Badge>;
}
