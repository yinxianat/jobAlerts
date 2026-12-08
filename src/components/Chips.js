"use client";
/**
 * Status chips (UX §4.1) and the provenance chip (UX §4.3). Chip text is
 * always present, so status is never conveyed by colour alone (UX §17).
 */
import { useId, useState } from "react";
import { jobStatusView, sourceStatusView } from "#lib/client/status.js";
import { formatShortDate, safeHref } from "#lib/client/format.js";
import { aiJudgmentView } from "#lib/client/research.js";
import { Badge } from "@/components/ui/Misc.js";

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
 * focus or tap, and is also the chip's accessible description. A Cited chip
 * links to its verified source (V1-27): the link's visible text is the host,
 * and `rel="noopener noreferrer nofollow"`. Without a usable link it is a
 * plain chip (and the host, if given, is plain text).
 * @param {{kind:"measured"|"cited"|"ai_judgment"|"ai_generated", href?:string|null, host?:string|null}} props
 */
export function ProvenanceChip({ kind, href, host }) {
  const meta = PROVENANCE[kind] || PROVENANCE.measured;
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const link = kind === "cited" ? safeHref(href) : null;
  let shownHost = typeof host === "string" ? host : "";
  if (link && !shownHost) {
    try {
      shownHost = new URL(link).host;
    } catch {
      shownHost = "";
    }
  }
  shownHost = shownHost.replace(/^www\./, "");
  const chip = (
    <Badge tone={meta.tone}>
      {meta.label}
      {link ? <span aria-hidden="true">↗</span> : null}
    </Badge>
  );
  return (
    <span className="relative inline-flex items-center" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      {link ? (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer nofollow"
          aria-describedby={tipId}
          className="inline-flex min-h-[24px] items-center gap-1 break-anywhere"
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
        >
          {chip}
          {shownHost ? <span className="text-[13px]">{shownHost}</span> : null}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : (
        <>
          <button type="button" aria-describedby={tipId} className="inline-flex min-h-[24px] items-center" onClick={() => setOpen((o) => !o)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
            {chip}
          </button>
          {kind === "cited" && shownHost ? <span className="ml-1 text-[13px] text-muted">{shownHost}</span> : null}
        </>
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
 * The provenance kind for a rule match reason (UX §8.2). F6 (R10): the rule `reasons` stay
 * Measured even when `method = "AI"`; the AI's own reasons arrive in `aiReasons` and are
 * labelled by <AiJudgment>.
 * @param {any} reason
 */
export function reasonProvenance(reason) {
  const src = typeof reason === "object" && reason ? reason.source || reason.method : null;
  return src === "AI" || src === "ai" ? "ai_judgment" : "measured";
}

/**
 * The "AI judgment" chip and the AI's reasons for a match (R10), or nothing when
 * `method !== "AI"`. Dealbreakers show only when the match is hidden. Plain text only.
 * @param {{match:any, compact?:boolean}} props compact: one line for job rows
 */
export function AiJudgment({ match, compact = false }) {
  const v = aiJudgmentView(match);
  if (!v) return null;
  if (compact) {
    const line = v.dealbreakers.length ? v.dealbreakers[0] : v.reasons[0] || "";
    return (
      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] text-muted">
        <ProvenanceChip kind="ai_judgment" />
        {line ? <span className="pre-line break-anywhere">{line}</span> : null}
      </p>
    );
  }
  return (
    <div className="rounded-md border border-border bg-surface p-3">
      <p className="flex flex-wrap items-center gap-2 font-semibold">
        <ProvenanceChip kind="ai_judgment" />
        <span>The AI&apos;s view of this match</span>
      </p>
      {v.reasons.length ? (
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {v.reasons.map((r, i) => (
            <li key={i} className="pre-line break-anywhere">
              {r}
            </li>
          ))}
        </ul>
      ) : match.aiReasons ? (
        <p className="mt-2 text-muted">The AI gave no reasons for this one.</p>
      ) : null}
      {v.dealbreakers.length ? (
        <>
          <p className="mt-3 font-semibold">Why it&apos;s hidden</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {v.dealbreakers.map((r, i) => (
              <li key={i} className="pre-line break-anywhere">
                {r}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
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
