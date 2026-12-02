"use client";
/**
 * Status chips (UX §4.1) and the provenance chip (UX §4.3). Chip text is
 * always present, so status is never conveyed by colour alone (UX §17).
 */
import { useId, useState } from "react";
import { jobStatusView, sourceStatusView } from "#lib/client/status.js";
import { formatShortDate, safeHref } from "#lib/client/format.js";
import { Badge } from "@/components/ui/Misc.js";
import Icon from "@/components/ui/icons.js";

/** @param {{status:string}} props */
export function JobStatusChip({ status }) {
  const v = jobStatusView(status);
  return <Badge tone={v.tone}>{v.label}</Badge>;
}

/**
 * @param {{status:string, paused?:boolean}} props `paused` = paused for this user
 */
export function SourceStatusChip({ status, paused = false }) {
  const v = sourceStatusView(paused ? "PAUSED" : status);
  return (
    <Badge tone={v.tone}>
      {v.spinner ? <span className="spinner" aria-hidden="true" style={{ width: 10, height: 10 }} /> : null}
      {v.label}
    </Badge>
  );
}

/**
 * "Closed by company · Dec 3", or "No longer checked" for inactive sources
 * (Brief v1 change 7: never shown as a company close).
 * @param {{closedAt?:string|null, closedReason?:string|null}} props
 */
export function ClosedBadge({ closedAt, closedReason }) {
  if (!closedAt) return null;
  if (closedReason === "SOURCE_INACTIVE") return <Badge tone="muted">No longer checked</Badge>;
  return <Badge tone="muted">Closed by company · {formatShortDate(closedAt)}</Badge>;
}

const PROVENANCE = {
  measured: { label: "Measured", tone: "neutral", tip: "Counted by CareerPlans from the job postings it collected." },
  cited: { label: "Cited", tone: "neutral", tip: "Stated on the linked page. We checked the quote exists there." },
  ai_judgment: { label: "AI judgment", tone: "info", tip: "The AI's opinion, based on the information shown. Treat it as advice." },
  ai_generated: { label: "AI-generated", tone: "info", tip: "Written by the AI for practice. Not a question this company is known to ask." },
};

/**
 * Provenance chip with its tooltip copy (UX §4.3). The tip opens on hover,
 * focus or tap, and is also the chip's accessible description.
 * @param {{kind:"measured"|"cited"|"ai_judgment"|"ai_generated", href?:string}} props
 */
export function ProvenanceChip({ kind, href }) {
  const meta = PROVENANCE[kind] || PROVENANCE.measured;
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const link = kind === "cited" ? safeHref(href) : null;
  const chip = (
    <Badge tone={meta.tone}>
      {meta.label}
      {link ? <Icon name="external" size={12} /> : null}
    </Badge>
  );
  return (
    <span className="relative inline-flex" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      {link ? (
        <a href={link} target="_blank" rel="noopener noreferrer nofollow" aria-describedby={tipId} className="no-underline" onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
          {chip}
        </a>
      ) : (
        <button type="button" aria-describedby={tipId} className="inline-flex min-h-[24px] items-center" onClick={() => setOpen((o) => !o)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
          {chip}
        </button>
      )}
      <span
        id={tipId}
        role="tooltip"
        className={`${open ? "" : "sr-only"} absolute bottom-full left-0 z-40 mb-1 w-[240px] rounded-sm bg-text px-3 py-2 text-[13px] text-bg shadow-2`}
      >
        {meta.tip}
      </span>
    </span>
  );
}

/**
 * The provenance kind for a match reason: rules are Measured, AI is AI judgment (UX §8.2).
 * @param {{method?:string}} match
 * @param {any} reason
 */
export function reasonProvenance(match, reason) {
  const src = typeof reason === "object" && reason ? reason.source || reason.method : null;
  if (src === "AI" || src === "ai") return "ai_judgment";
  if (src === "RULES" || src === "rules") return "measured";
  return match?.method === "AI" ? "ai_judgment" : "measured";
}

/**
 * Reasons may be strings or {text|label}; render text only.
 * @param {any} reason
 * @returns {string}
 */
export function reasonText(reason) {
  if (typeof reason === "string") return reason;
  if (reason && typeof reason === "object") return String(reason.text || reason.label || reason.message || "");
  return "";
}
