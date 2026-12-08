"use client";
/**
 * Company detail (UX §9.3): Overview (company facts with provenance, hiring
 * pages with per-user actions, flags and "Find fresh link", notes, ★ Target,
 * Check now, stop watching) and Openings. No Prep/Practice tabs yet.
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { useApi, useNow } from "#lib/client/hooks.js";
import { SECTOR_LABEL, PENSION_LABEL } from "#lib/client/status.js";
import Tabs from "@/components/ui/Tabs.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextArea } from "@/components/ui/Field.js";
import { Badge, ErrorState, Skeleton } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import Icon from "@/components/ui/icons.js";
import { useUser } from "@/components/app/UserContext.js";
import RunBanner from "@/components/today/RunBanner.js";
import { TargetToggle } from "./CompaniesList.js";
import SourceRow from "./SourceRow.js";
import AddByLink from "./AddByLink.js";
import Openings from "./Openings.js";
import CompanyFacts from "./CompanyFacts.js";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "openings", label: "Openings" },
];

/** @param {{id:string, initialTab:"overview"|"openings", replaceSourceId?:string|null, relinkSourceId?:string|null}} props */
export default function CompanyDetail({ id, initialTab, replaceSourceId, relinkSourceId }) {
  const router = useRouter();
  const { user } = useUser();
  const isAdmin = Boolean(user?.isAdmin || user?.role === "ADMIN");
  const { toast } = useToast();
  const now = useNow();
  const { status, data, error, refresh, setData } = useApi(`/api/companies/${encodeURIComponent(id)}`);
  const [tab, setTab] = useState(initialTab);
  const [hiddenSources, setHiddenSources] = useState(() => new Set());
  const [notes, setNotes] = useState(null);
  const [notesBusy, setNotesBusy] = useState(false);
  const [notesError, setNotesError] = useState(null);
  const [runId, setRunId] = useState(null);
  const [runError, setRunError] = useState(null);
  const [leaving, setLeaving] = useState(false);
  const [adding, setAdding] = useState(false);

  function go(t) {
    setTab(t);
    window.history.replaceState(window.history.state, "", `/companies/${encodeURIComponent(id)}${t === "openings" ? "?tab=openings" : ""}`);
  }

  if (status === "loading" && !data) return <Skeleton lines={8} height={20} />;
  if (!data?.company) {
    return (
      <div>
        <Link href="/companies" className="inline-flex min-h-[44px] items-center gap-1">
          <Icon name="chevronLeft" size={18} /> Companies
        </Link>
        <ErrorState title="We couldn't load this company." error={error} onRetry={refresh} />
      </div>
    );
  }

  const company = data.company;
  const watch = data.watch || {};
  const name = watch.displayName || company.displayName || company.name || "Company";
  const sources = (Array.isArray(data.sources) ? data.sources : []).filter((s) => !hiddenSources.has(s.id));
  const hide = (sid) => setHiddenSources((s) => new Set(s).add(sid));
  const unhide = (sid) =>
    setHiddenSources((s) => {
      const n = new Set(s);
      n.delete(sid);
      return n;
    });

  async function checkNow() {
    setRunError(null);
    try {
      const res = await api("/api/check-runs", { method: "POST", body: { companyId: company.id } });
      setRunId(res.checkRunId);
    } catch (err) {
      setRunError(err);
    }
  }

  async function saveNotes() {
    setNotesBusy(true);
    setNotesError(null);
    try {
      await api(`/api/companies/${encodeURIComponent(company.id)}/watch`, { method: "PATCH", body: { notes: (notes ?? "").slice(0, 2000) } });
      setData((d) => ({ ...d, watch: { ...d.watch, notes } }));
      setNotes(null);
      toast({ message: "Saved ✓" });
    } catch (err) {
      setNotesError(err);
    } finally {
      setNotesBusy(false);
    }
  }

  function stopWatching() {
    setLeaving(true);
    let undone = false;
    toast({
      message: `Stopped watching ${name}.`,
      action: {
        label: "Undo",
        onClick: () => {
          undone = true;
          setLeaving(false);
        },
      },
      onExpire: () => {
        if (undone) return;
        api(`/api/companies/${encodeURIComponent(company.id)}/watch`, { method: "DELETE" })
          .then(() => router.push("/companies"))
          .catch(() => {
            setLeaving(false);
            toast({ message: `Couldn't stop watching ${name}. Try again.`, tone: "danger" });
          });
      },
    });
  }

  return (
    <div>
      <Link href="/companies" className="inline-flex min-h-[44px] items-center gap-1">
        <Icon name="chevronLeft" size={18} /> Companies
      </Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-semibold leading-tight break-anywhere">{name}</h1>
          <div className="mt-1 flex flex-wrap gap-1">
            {company.sector && company.sector !== "UNKNOWN" ? <Badge>{SECTOR_LABEL[company.sector] || company.sector}</Badge> : null}
            {company.pension && company.pension !== "UNKNOWN" ? <Badge tone={company.pension === "DEFINED_BENEFIT" ? "success" : "neutral"}>{PENSION_LABEL[company.pension]}</Badge> : null}
            {Number.isFinite(data.openings?.count) ? <Badge tone="muted">{data.openings.count} open roles</Badge> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <TargetToggle companyId={company.id} isTarget={Boolean(watch.isTarget)} name={name} withLabel />
          <Button variant="secondary" icon="refresh" onClick={checkNow} disabled={Boolean(runId) || leaving}>
            Check now
          </Button>
        </div>
      </div>
      {leaving ? (
        <Alert tone="warning" className="mt-4">
          You&apos;re about to stop watching {name}. Use Undo in the message below to keep it.
        </Alert>
      ) : null}
      {runId ? (
        <div className="mt-3">
          <RunBanner
            key={runId}
            runId={runId}
            onFinished={() => {
              setRunId(null);
              refresh();
            }}
          />
        </div>
      ) : null}
      {runError ? <ErrorAlert error={runError} context="check_now" onRetry={checkNow} onDismiss={() => setRunError(null)} className="mt-3" /> : null}

      <Tabs tabs={TABS} value={tab} onChange={go} ariaLabel="Company sections" idPrefix="cd" className="mt-5" />
      <div role="tabpanel" id={`cd-panel-${tab}`} aria-labelledby={`cd-${tab}`} className="mt-4">
        {tab === "overview" ? (
          <div className="space-y-8">
            <CompanyFacts companyId={company.id} companyName={name} facts={data.facts} isAdmin={isAdmin} onChanged={refresh} />
            <section>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[20px] font-semibold">Hiring pages</h2>
                {!adding && sources.length ? (
                  <Button variant="secondary" icon="plus" onClick={() => setAdding(true)}>
                    Add another hiring page
                  </Button>
                ) : null}
              </div>
              {adding ? (
                <div className="mb-4 rounded-md border border-border bg-surface p-4 shadow-1">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="font-semibold">Add another hiring page</h3>
                    <Button variant="text" onClick={() => setAdding(false)}>
                      Cancel
                    </Button>
                  </div>
                  <AddByLink
                    addTo={{ companyId: company.id, companyName: name }}
                    onDone={(res) => {
                      setAdding(false);
                      toast({ message: "Hiring page added. We're checking it now." });
                      if (res?.firstCheckRunId) setRunId(res.firstCheckRunId);
                      refresh();
                    }}
                  />
                </div>
              ) : null}
              {sources.length === 0 ? (
                adding ? null : (
                  <div className="flex flex-wrap items-center gap-3">
                    <p className="text-muted">No hiring pages yet.</p>
                    <Button variant="secondary" icon="plus" onClick={() => setAdding(true)}>
                      Add a hiring page
                    </Button>
                  </div>
                )
              ) : (
                <ul className="divide-y divide-border rounded-md border border-border bg-surface px-4 shadow-1">
                  {sources.map((s) => (
                    <SourceRow
                      key={s.id}
                      source={s}
                      company={{ ...company, displayName: name }}
                      isAdmin={isAdmin}
                      now={now}
                      startReplace={replaceSourceId === s.id}
                      startRelink={relinkSourceId === s.id}
                      onChanged={refresh}
                      onRemoved={hide}
                      onRestored={unhide}
                    />
                  ))}
                </ul>
              )}
            </section>
            <section>
              <h2 className="mb-2 text-[20px] font-semibold">Notes</h2>
              <TextArea label="Your notes on this company" hideLabel value={notes ?? watch.notes ?? ""} onChange={(e) => setNotes(e.target.value)} maxLength={2000} minHeight={88} placeholder="Anything you want to remember about this company" />
              {notes !== null && notes !== (watch.notes ?? "") ? (
                <Button className="mt-2" variant="secondary" onClick={saveNotes} loading={notesBusy}>
                  Save notes
                </Button>
              ) : null}
              {notesError ? <ErrorAlert error={notesError} context="save" onRetry={saveNotes} className="mt-2" /> : null}
            </section>
            <section className="border-t border-border pt-6">
              <Button variant="danger-text" onClick={stopWatching} disabled={leaving}>
                Stop watching {name}
              </Button>
            </section>
          </div>
        ) : (
          <Openings companyId={company.id} />
        )}
      </div>
    </div>
  );
}
