"use client";
/**
 * Company → Overview → facts (UX §9.3 as updated 2026-12-03, Brief V1-18, F2).
 * - A facts table with provenance chips from the server enum: Measured, Cited ↗ (the
 *   host is the link text), AI judgment. Quotes are shown beside the value.
 * - "Researched {date} · [Recheck]"; "Research facts" when never researched and the
 *   user has budget (`actions.research`); recheck is limited to once per 24 h.
 * - The "What changed" dialog is informational (before → after, with sources).
 * - A value → different value change waits for an administrator (pending-admin note);
 *   admins can Apply or Dismiss it here.
 * Every model string is React text (`pre-line`); links only from verified URL fields.
 */
import { useState } from "react";
import { api } from "#lib/client/api.js";
import { formatDate, formatDateTime } from "#lib/client/format.js";
import { factRows, factsChanges, proposalLines, proposalSentence, researchStageLine, RESEARCH_EXPECTED_TEXT, RESEARCH_SLOW_MS, verifiedLink } from "#lib/client/research.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import Dialog from "@/components/ui/Dialog.js";
import { useToast } from "@/components/ui/Toast.js";
import WorkProgress from "@/components/WorkProgress.js";
import { ProvenanceChip } from "@/components/Chips.js";
import { HostLink } from "./SearchByName.js";

/** "12-3456789" for a 9-digit EIN. */
function einText(ein) {
  return `${ein.slice(0, 2)}-${ein.slice(2)}`;
}

/** One fact's value cell: value (website as a host link), then its quote. */
function FactValue({ row }) {
  return (
    <div className="min-w-0">
      <p className="break-anywhere">{row.websiteLink ? <HostLink link={row.websiteLink} /> : row.value}</p>
      {row.quote ? <p className="pre-line mt-0.5 text-[14px] text-muted break-anywhere">&ldquo;{row.quote}&rdquo;</p> : null}
    </div>
  );
}

/** The provenance chip for a row (null provenance → no chip). */
function RowChip({ row }) {
  if (!row.provenance) return null;
  return <ProvenanceChip kind={row.provenance} href={row.source?.href} host={row.source?.host} />;
}

/** The "What changed" dialog (informational). */
function ChangesDialog({ open, onClose, changes, previousAt }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="What changed"
      description={previousAt ? `Compared with the facts from ${formatDate(previousAt)}. Changes to a known value wait for an administrator and aren't shown here.` : "Compared with the earlier facts."}
      actions={<Button onClick={onClose}>Close</Button>}
    >
      {changes.length ? (
        <ul className="space-y-3">
          {changes.map((c) => (
            <li key={c.field}>
              <p className="font-semibold">{c.label}</p>
              <p className="break-anywhere">
                {c.from} → {c.to}
              </p>
              {c.source ? (
                <p className="text-[14px]">
                  Source: <HostLink link={c.source} />
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p>Nothing changed.</p>
      )}
    </Dialog>
  );
}

/** Admin review of a pending proposal (POST /api/admin/companies/:id/facts). */
function ProposalReview({ companyId, onDone }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  async function act(action) {
    setBusy(action);
    setError(null);
    try {
      const res = await api(`/api/admin/companies/${encodeURIComponent(companyId)}/facts`, { method: "POST", body: { action } });
      toast({ message: action === "apply" ? `Applied ${res?.applied?.length || 0} ${res?.applied?.length === 1 ? "change" : "changes"}.` : "Dismissed. The current facts stay." });
      onDone();
    } catch (err) {
      setError({ err, action });
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => act("apply")} loading={busy === "apply"} disabled={Boolean(busy)}>
          Apply
        </Button>
        <Button variant="secondary" onClick={() => act("dismiss")} loading={busy === "dismiss"} disabled={Boolean(busy)}>
          Dismiss
        </Button>
      </div>
      {error ? <ErrorAlert error={error.err} context="admin" onRetry={() => act(error.action)} onDismiss={() => setError(null)} className="mt-2" compact /> : null}
    </div>
  );
}

/** The pending-admin note (and, for admins, Apply/Dismiss). */
export function ProposalNote({ proposal, companyId, isAdmin, onChanged }) {
  const lines = proposalLines(proposal);
  if (!lines.length) return null;
  return (
    <Alert tone="warning" title={proposalSentence(proposal)}>
      <ul className="mt-1 space-y-2">
        {lines.map((l) => (
          <li key={l.field}>
            <p className="break-anywhere">
              <span className="font-semibold">{l.label}:</span> {l.from} → {l.to}
            </p>
            {l.quote ? <p className="pre-line text-[14px] text-muted break-anywhere">&ldquo;{l.quote}&rdquo;</p> : null}
            {l.provenance ? (
              <p className="mt-0.5">
                <ProvenanceChip kind={l.provenance} href={l.source?.href} host={l.source?.host} />
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      {isAdmin ? <ProposalReview companyId={companyId} onDone={onChanged} /> : null}
    </Alert>
  );
}

/**
 * @param {{companyId:string, companyName:string, facts:any, isAdmin:boolean, onChanged:() => void}} props
 */
export default function CompanyFacts({ companyId, companyName, facts, isAdmin, onChanged }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [startedId, setStartedId] = useState(null);
  const [mode, setMode] = useState(null);
  const [error, setError] = useState(null);
  const [failed, setFailed] = useState(null);
  const [changesOpen, setChangesOpen] = useState(false);
  if (!facts || typeof facts !== "object") return null;

  const rows = factRows(facts.rows);
  const low = factRows(facts.lowConfidence);
  const actions = facts.actions || {};
  const researched = Boolean(facts.researchedAt);
  const changes = facts.previous ? factsChanges(facts.previous.rows, facts.rows) : [];
  const workId = startedId || facts.workItemId || null;
  const othersRunning = facts.inProgress && !workId;
  const ein = typeof facts.ein === "string" && /^\d{9}$/.test(facts.ein) ? facts.ein : null;
  const einLink = ein ? verifiedLink(`https://projects.propublica.org/nonprofits/organizations/${ein}`) : null;
  const sources = (Array.isArray(facts.sources) ? facts.sources : []).map((s) => ({ link: verifiedLink(s?.url), title: typeof s?.title === "string" ? s.title.slice(0, 200) : "" })).filter((s) => s.link);

  async function start() {
    setBusy(true);
    setError(null);
    setFailed(null);
    try {
      const res = await api(`/api/companies/${encodeURIComponent(companyId)}/facts/recheck`, { method: "POST", body: {} });
      setMode(res?.mode || (researched ? "recheck" : "research"));
      setStartedId(res.workItemId);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  function done(result) {
    setStartedId(null);
    const proposed = Array.isArray(result?.proposed) ? result.proposed.length : 0;
    const applied = Array.isArray(result?.applied) ? result.applied.length : 0;
    if (proposed) toast({ message: "Some facts differ from what we had; an administrator will review them." });
    else if (applied) toast({ message: `Facts updated (${applied} ${applied === 1 ? "fact" : "facts"}).` });
    else toast({ message: "Facts checked. Nothing new was confirmed." });
    onChanged();
  }

  const header = (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h2 id="facts-h" className="text-[20px] font-semibold">
        Company facts<span className="sr-only"> for {companyName}</span>
      </h2>
      {researched ? (
        <p className="flex flex-wrap items-center gap-2 text-[14px] text-muted">
          <span>Researched {formatDate(facts.researchedAt)}</span>
          {actions.recheck && !workId ? (
            <>
              <span aria-hidden="true">·</span>
              <Button variant="text" onClick={start} loading={busy}>
                Recheck
              </Button>
            </>
          ) : actions.recheckAvailableAt ? (
            <span>· Recheck available {formatDateTime(actions.recheckAvailableAt)}</span>
          ) : null}
          {changes.length ? (
            <>
              <span aria-hidden="true">·</span>
              <Button variant="text" onClick={() => setChangesOpen(true)}>
                What changed
              </Button>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );

  return (
    <section aria-labelledby="facts-h">
      {header}

      {facts.proposal ? (
        <div className="mb-3">
          <ProposalNote proposal={facts.proposal} companyId={companyId} isAdmin={isAdmin} onChanged={onChanged} />
        </div>
      ) : null}

      {workId ? (
        <div className="mb-3">
          <WorkProgress
            key={workId}
            id={workId}
            label={mode === "recheck" || (researched && mode !== "research") ? "Rechecking the facts" : "Researching the facts"}
            expectedText={RESEARCH_EXPECTED_TEXT}
            slowAfterMs={RESEARCH_SLOW_MS}
            describe={(w) => researchStageLine(w?.progress)}
            onDone={done}
            onFailed={(err) => {
              setStartedId(null);
              setFailed(err);
            }}
            onCancelled={() => {
              setStartedId(null);
              onChanged();
            }}
          />
        </div>
      ) : null}

      {othersRunning ? (
        <Alert tone="info" className="mb-3" action={{ label: "Refresh", onClick: onChanged }}>
          Facts research for this company is already running. Check back in a minute.
        </Alert>
      ) : null}

      {failed ? (
        <div className="mb-3">
          {researched ? (
            <Alert tone="warning" onDismiss={() => setFailed(null)}>
              Recheck failed; showing the facts from {formatDate(facts.researchedAt)}.
            </Alert>
          ) : null}
          <ErrorAlert error={failed} context="facts" onRetry={researched ? undefined : start} onDismiss={() => setFailed(null)} className={researched ? "mt-2" : ""} compact />
        </div>
      ) : null}

      {error ? <ErrorAlert error={error} context="facts" onRetry={start} onDismiss={() => setError(null)} className="mb-3" compact /> : null}

      {facts.status === "FAILED" && researched && !failed && !workId ? (
        <p className="mb-2 text-[14px] text-muted">Recheck failed; showing the facts from {formatDate(facts.researchedAt)}.</p>
      ) : null}

      {rows.length ? (
        <div className="rounded-md border border-border bg-surface shadow-1">
          <dl className="divide-y divide-border">
            {rows.map((r) => (
              <div key={r.field} className="grid gap-1 px-4 py-3 sm:grid-cols-[160px_minmax(0,1fr)_auto] sm:items-start sm:gap-3">
                <dt className="font-semibold">{r.label}</dt>
                <dd className="min-w-0">
                  <FactValue row={r} />
                </dd>
                <dd className="sm:text-right">
                  <RowChip row={r} />
                </dd>
              </div>
            ))}
            {ein ? (
              <div className="grid gap-1 px-4 py-3 sm:grid-cols-[160px_minmax(0,1fr)_auto] sm:items-start sm:gap-3">
                <dt className="font-semibold">Nonprofit EIN</dt>
                <dd className="tabular">{einText(ein)}</dd>
                <dd className="sm:text-right">{einLink ? <ProvenanceChip kind="cited" href={einLink.href} host={einLink.host} /> : null}</dd>
              </div>
            ) : null}
          </dl>
        </div>
      ) : !workId ? (
        <div className="rounded-md border border-border bg-surface p-4">
          <p>{researched ? "We couldn't confirm any facts about this company from official sources." : "We haven't researched this company yet."}</p>
          {actions.research ? (
            <>
              <p className="mt-1 text-[14px] text-muted">We look for its sector, pension and headquarters on official pages, and show where each fact comes from. It usually takes under a minute and uses some of today&apos;s AI allowance.</p>
              <Button className="mt-3" onClick={start} loading={busy}>
                Research facts
              </Button>
            </>
          ) : null}
        </div>
      ) : null}

      {facts.incomplete && rows.length ? <p className="mt-2 text-[14px] text-muted">Some pages couldn&apos;t be read, so these facts may be incomplete.</p> : null}

      {low.length ? (
        <details className="mt-3 rounded-md border border-border bg-surface p-3">
          <summary className="min-h-[24px] cursor-pointer font-semibold">Not confirmed ({low.length})</summary>
          <p className="mt-1 text-[14px] text-muted">We read these on pages that aren&apos;t official sources, so we didn&apos;t use them.</p>
          <ul className="mt-2 space-y-2">
            {low.map((r, i) => (
              <li key={`${r.field}-${i}`} className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">{r.label}</p>
                  <FactValue row={r} />
                  {r.source ? (
                    <p className="text-[14px]">
                      Source: <HostLink link={r.source} />
                    </p>
                  ) : null}
                </div>
                <ProvenanceChip kind="ai_judgment" />
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {sources.length ? (
        <details className="mt-3 rounded-md border border-border bg-surface p-3 text-[14px]">
          <summary className="min-h-[24px] cursor-pointer font-semibold">Pages we read ({sources.length})</summary>
          <ul className="mt-2 space-y-1">
            {sources.map((s, i) => (
              <li key={i} className="break-anywhere">
                <HostLink link={s.link} />
                {s.title ? <span className="text-muted"> · {s.title}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <ChangesDialog open={changesOpen} onClose={() => setChangesOpen(false)} changes={changes} previousAt={facts.previous?.researchedAt} />
    </section>
  );
}
