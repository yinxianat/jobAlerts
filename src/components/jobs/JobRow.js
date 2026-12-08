"use client";
/**
 * One job row (Today groups and the Jobs list): title link to the detail,
 * location/workplace, posted age, score, top reasons, status chip, and the
 * posting link ↗ (new tab, rel="noopener noreferrer nofollow").
 * R2-8: a "Possible match" chip when `band === "possible"` (40–59).
 * R2-10: in the tracker tabs the meta line shows when you applied (or moved
 * it) instead of the posted age, plus "No update for {n} days" when stale.
 */
import Link from "next/link";
import { shortAge, safeHref } from "#lib/client/format.js";
import { trackerLine, staleLine } from "#lib/client/tracker.js";
import { WORKPLACE_LABEL } from "#lib/client/status.js";
import Icon from "@/components/ui/icons.js";
import { Badge } from "@/components/ui/Misc.js";
import { JobStatusChip, ClosedBadge, AiJudgment, reasonText } from "@/components/Chips.js";

/** "Sacramento, CA (Hybrid)" */
export function placeLine(posting) {
  const wp = WORKPLACE_LABEL[posting?.workplace] || "";
  const loc = posting?.locationText || "";
  if (loc && wp && !loc.toLowerCase().includes(wp.toLowerCase())) return `${loc} (${wp})`;
  return loc || wp || "";
}

/**
 * @param {{match:any, showCompany?:boolean, showStatus?:boolean, actions?:any, now?:number, tab?:string}} props
 */
export default function JobRow({ match, showCompany = false, showStatus = false, actions, now, tab }) {
  const p = match.posting || {};
  const href = safeHref(p.url);
  const reasons = Array.isArray(match.reasons) ? match.reasons.map(reasonText).filter(Boolean).slice(0, 3) : [];
  const place = placeLine(p);
  const posted = shortAge(p.postedAt || p.firstSeenAt, now);
  const tracker = trackerLine(match, tab);
  const staleText = staleLine(match, now ?? 0);
  const possible = match.band === "possible";
  return (
    <li className="group flex items-start gap-3 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <Link href={`/jobs/${encodeURIComponent(match.id)}`} className="font-semibold break-anywhere">
            {p.title || "Untitled role"}
          </Link>
          {match.status === "NEW" && !showStatus ? <span className="sr-only">(new)</span> : null}
          {showStatus ? <JobStatusChip status={match.status} /> : null}
          {possible ? (
            <Badge tone="muted" title="Matches part of your profile (score 40–59).">
              Possible match
            </Badge>
          ) : null}
          {staleText ? <Badge tone="warning">{staleText}</Badge> : null}
          <ClosedBadge closedAt={p.closedAt} closedReason={p.closedReason} />
        </div>
        <p className="text-[15px] text-muted break-anywhere">
          {[showCompany ? match.company?.displayName || match.company?.name : null, place, tracker || (posted ? `posted ${posted}` : null)].filter(Boolean).join(" · ")}
        </p>
        {reasons.length ? <p className="text-[14px] text-muted break-anywhere">{reasons.join(" · ")}</p> : null}
        <AiJudgment match={match} compact />
      </div>
      <div className="flex flex-none items-center gap-1">
        {actions}
        {Number.isFinite(match.score) ? (
          <span className="min-w-[2.5ch] text-right font-semibold tabular" title="Match score (0–100)" aria-label={`Match score ${match.score}`}>
            {match.score}
          </span>
        ) : null}
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            aria-label={`Open posting for ${p.title || "this role"} (new tab)`}
            title="Open posting"
            className="inline-flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-text"
          >
            <Icon name="external" size={18} />
          </a>
        ) : null}
      </div>
    </li>
  );
}
