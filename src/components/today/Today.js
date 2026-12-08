"use client";
/**
 * Today (UX §7). Everything comes from GET /api/today (Brief v1 change 39,
 * round-2 shape R2-2…R2-5, R2-8): the schedule state, `lastChecked`,
 * `myActiveRun`, `allSourcesOk`, flags (full and muted), strong and possible
 * matches, and stale. The schedule and the "no new jobs" rule are never
 * worked out here; the copy that says "nothing new and everything checked"
 * appears only when the API says allSourcesOk. A missing field falls back to
 * the safe, non-pretending state.
 */
import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import FeedTodayCard from "@/components/feed/FeedTodayCard.js";
import { api } from "#lib/client/api.js";
import { useApi, useNow } from "#lib/client/hooks.js";
import { formatClock } from "#lib/client/format.js";
import { checkedLine, emptyLine, missedButCheckedLine, summaryLine } from "#lib/client/today-copy.js";
import { SECTOR_LABEL, PENSION_LABEL } from "#lib/client/status.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { EmptyState, ErrorState, Skeleton, Badge } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import { useUser } from "@/components/app/UserContext.js";
import FlagCard from "@/components/FlagCard.js";
import JobRow from "@/components/jobs/JobRow.js";
import RunBanner, { STUCK_COPY } from "./RunBanner.js";

function SectionTitle({ children, count, action }) {
  return (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-[14px] font-semibold tracking-[.04em] text-muted uppercase">
        {children}
        {Number.isFinite(count) ? ` (${count})` : ""}
      </h2>
      {action}
    </div>
  );
}

function companyMeta(c) {
  const bits = [];
  if (c?.sector && c.sector !== "UNKNOWN") bits.push(SECTOR_LABEL[c.sector] || c.sector);
  if (c?.pension === "DEFINED_BENEFIT" || c?.pension === "HYBRID") bits.push(PENSION_LABEL[c.pension]);
  return bits;
}

function TodaySkeleton() {
  return (
    <div>
      <Skeleton lines={2} height={18} widths={["40%", "60%"]} />
      <Skeleton variant="row" count={4} className="mt-6" />
    </div>
  );
}

const plural = (n, one, many) => (n === 1 ? one : many);

/** Non-empty company groups only. */
function groupsOf(list) {
  return Array.isArray(list) ? list.filter((g) => Array.isArray(g?.jobs) && g.jobs.length) : [];
}

function CompanyGroups({ groups, now }) {
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <div key={g.company?.id || g.company?.name} className="rounded-md border border-border bg-surface px-4 shadow-1">
          <div className="flex flex-wrap items-center gap-2 border-b border-border py-3">
            <Link href={`/companies/${encodeURIComponent(g.company?.id || "")}`} className="font-semibold text-text">
              {g.company?.displayName || g.company?.name || "Company"}
            </Link>
            {companyMeta(g.company).map((m) => (
              <Badge key={m} tone={m.startsWith("Pension") ? "success" : "neutral"}>
                {m}
              </Badge>
            ))}
          </div>
          <ul className="divide-y divide-border">
            {g.jobs.map((m) => (
              <JobRow key={m.id} match={m} now={now} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export default function Today() {
  const { user } = useUser();
  const isAdmin = Boolean(user?.isAdmin || user?.role === "ADMIN");
  const { status, data, error, refresh } = useApi("/api/today");
  const { toast } = useToast();
  const now = useNow();
  const [hidden, setHidden] = useState(() => new Set());
  const [checkRunId, setCheckRunId] = useState(null);
  const [stuckRunId, setStuckRunId] = useState(null);
  const [checkError, setCheckError] = useState(null);
  const [checking, setChecking] = useState(false);
  const [marking, setMarking] = useState(false);
  const [markError, setMarkError] = useState(null);
  const [showPossible, setShowPossible] = useState(false);

  const run = data?.todayRun || null;
  const flags = useMemo(() => {
    const list = Array.isArray(data?.flags) ? data.flags.filter((f) => !hidden.has(f.sourceId)) : [];
    // Full flags first, then the quiet "couldn't check today" lines.
    return [...list.filter((f) => f.severity !== "muted"), ...list.filter((f) => f.severity === "muted")];
  }, [data, hidden]);

  const checkNow = useCallback(async () => {
    setCheckError(null);
    setChecking(true);
    try {
      const res = await api("/api/check-runs", { method: "POST", body: {} });
      setStuckRunId(null);
      setCheckRunId(res.checkRunId);
    } catch (err) {
      setCheckError(err);
    } finally {
      setChecking(false);
    }
  }, []);

  const onRunFinished = useCallback(
    (final) => {
      setCheckRunId(null);
      // R2-8: the toast counts strong matches only (possible ones show under "Possible matches").
      const n = Number.isFinite(final?.myNewStrongMatches) ? final.myNewStrongMatches : final?.myNewMatches;
      if (final && Number.isFinite(n)) {
        toast({ message: n === 1 ? "Check finished. 1 new match." : `Check finished. ${n} new matches.` });
      }
      refresh();
    },
    [refresh, toast]
  );

  async function markAllSeen() {
    setMarking(true);
    setMarkError(null);
    try {
      await api("/api/today/mark-seen", { method: "POST", body: {} });
      refresh();
    } catch (err) {
      setMarkError(err);
    } finally {
      setMarking(false);
    }
  }

  if (status === "loading" && !data) {
    return (
      <>
        <h1 className="mb-4 text-[28px] font-semibold">Today</h1>
        <TodaySkeleton />
      </>
    );
  }
  if (!data) {
    return (
      <>
        <h1 className="mb-4 text-[28px] font-semibold">Today</h1>
        <ErrorState title="We couldn't load Today." error={error} onRetry={refresh} />
      </>
    );
  }

  const summary = data.sourceSummary || {};
  const groups = groupsOf(data.newMatches);
  const possibleGroups = groupsOf(data.possibleMatches);
  const newCount = groups.reduce((n, g) => n + g.jobs.length, 0);
  const possibleCount = Number.isFinite(data.possibleCount) ? data.possibleCount : possibleGroups.reduce((n, g) => n + g.jobs.length, 0);
  const stale = Array.isArray(data.stale) ? data.stale : [];
  const stalled = run?.state === "stalled";

  // The caller's own manual run (this tab's Check now, or one that survives a reload via myActiveRun).
  const myRun = checkRunId ? { checkRunId, initial: null } : data.myActiveRun?.checkRunId ? { checkRunId: data.myActiveRun.checkRunId, initial: data.myActiveRun } : null;
  // The scheduled run's progress, scoped to the caller's pages (only while it is really running).
  const scheduledRunning = !myRun && run?.state === "running" && run.checkRunId ? { checkRunId: run.checkRunId, initial: run } : null;
  const banner = myRun || scheduledRunning;
  // Check now is disabled only while the caller's own run is moving (never for a stalled one).
  const ownRunMoving = Boolean(myRun && stuckRunId !== myRun.checkRunId);
  const headerChecked = checkedLine(data.lastChecked, now);

  if (data.watchingCount === 0) {
    return (
      <>
        <h1 className="mb-4 text-[28px] font-semibold">Today</h1>
        <EmptyState icon="building" title="You're not watching any companies yet." action={{ label: "Add a company", href: "/companies/new" }} />
      </>
    );
  }

  const summaryText = summaryLine(summary);

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-[28px] font-semibold">Today</h1>
        <div className="flex flex-wrap items-center gap-3">
          {headerChecked ? <p className="text-muted">{headerChecked}</p> : null}
          <Button variant="secondary" icon="refresh" onClick={checkNow} loading={checking} disabled={ownRunMoving}>
            Check now
          </Button>
        </div>
      </div>

      {/* Run state: all copy chosen from todayRun.state and myActiveRun, computed server-side. */}
      <div className="mt-2 space-y-2">
        {banner ? (
          <RunBanner
            key={banner.checkRunId}
            runId={banner.checkRunId}
            initial={banner.initial}
            onFinished={onRunFinished}
            onStuck={() => setStuckRunId(banner.checkRunId)}
            onCheckNow={checkNow}
            checkNowBusy={checking}
          />
        ) : stalled ? (
          <Alert tone="warning" action={{ label: "Check now", onClick: checkNow, disabled: checking }}>
            {STUCK_COPY.replace("This check", "This morning's check")}
          </Alert>
        ) : run?.state === "scheduled" ? (
          <p className="text-muted">This morning&apos;s check runs at {formatClock(run.scheduledFor)} Pacific.</p>
        ) : missedButCheckedLine(data, now) ? (
          <p className="text-muted">{missedButCheckedLine(data, now)}</p>
        ) : run?.state === "missed" ? (
          <Alert tone="warning" action={{ label: "Check now", onClick: checkNow, disabled: checking }}>
            This morning&apos;s check didn&apos;t run.
          </Alert>
        ) : null}
        {summaryText ? <p className="tabular">{summaryText}</p> : null}
        {Number(summary.paused) > 0 ? (
          <p className="text-[15px] text-muted">
            {summary.paused} {plural(Number(summary.paused), "hiring page", "hiring pages")} paused by the admin. We don&apos;t check {plural(Number(summary.paused), "it", "them")} for now.
          </p>
        ) : null}
        {checkError ? <ErrorAlert error={checkError} context="check_now" onRetry={checkNow} onDismiss={() => setCheckError(null)} /> : null}
        {status === "error" && error ? <ErrorAlert error={error} onRetry={refresh} compact /> : null}
      </div>

      {flags.length ? (
        <section className="mt-8" aria-labelledby="attn">
          <SectionTitle count={flags.length}>
            <span id="attn">Needs attention</span>
          </SectionTitle>
          <div className="space-y-3">
            {flags.map((f) => (
              <FlagCard key={f.sourceId} flag={f} isAdmin={isAdmin} onHide={(id) => setHidden((s) => new Set(s).add(id))} onChanged={refresh} />
            ))}
          </div>
        </section>
      ) : null}

      <section className="mt-8" aria-labelledby="newm">
        <SectionTitle
          count={newCount}
          action={
            newCount || possibleCount ? (
              <Button variant="text" onClick={markAllSeen} loading={marking}>
                Mark all seen
              </Button>
            ) : null
          }
        >
          <span id="newm">New matches</span>
        </SectionTitle>
        {markError ? <ErrorAlert error={markError} context="save" onRetry={markAllSeen} onDismiss={() => setMarkError(null)} className="mb-3" /> : null}
        {groups.length ? (
          <CompanyGroups groups={groups} now={now} />
        ) : Number(summary.total) > 0 && data.lastChecked?.newestAt ? (
          <p className="rounded-md border border-border bg-surface p-4">{emptyLine(data, now)}</p>
        ) : (
          <p className="text-muted">New matches from the next check show here.</p>
        )}
      </section>

      {possibleCount > 0 ? (
        <section className="mt-6" aria-labelledby="possm">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-4 py-3">
            <p>
              <strong id="possm" className="font-semibold">
                Possible matches ({possibleCount})
              </strong>
              <span className="text-muted"> · These match part of your profile.</span>
            </p>
            <Button variant="text" onClick={() => setShowPossible((v) => !v)} aria-expanded={showPossible} aria-controls="possible-list">
              {showPossible ? "Hide" : "Show"}
            </Button>
          </div>
          {showPossible ? (
            <div id="possible-list" className="mt-3">
              {possibleGroups.length ? <CompanyGroups groups={possibleGroups} now={now} /> : <p className="text-muted">Open Jobs → New to see them.</p>}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Daily Questions (DQ-1): read-only card; it never starts a batch. */}
      <div className="mt-8">
        <FeedTodayCard />
      </div>

      {stale.length ? (
        <section className="mt-8" aria-labelledby="stale">
          <SectionTitle>
            <span id="stale">Stale</span>
          </SectionTitle>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface p-4">
            <p>
              {stale.length} {plural(stale.length, "application", "applications")} with no update in {user?.staleDays || 14}+ days
            </p>
            <Button variant="secondary" href="/jobs?tab=applied">
              Review
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
