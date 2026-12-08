"use client";
/**
 * Job detail (UX §8.2). Opening a NEW job sends PATCH {status:"SEEN"} once
 * (Brief v1 change 41: GET never changes state). The description is plain
 * text only, collapsible after 12 lines. The posting link opens in a new
 * tab with rel="noopener noreferrer nofollow".
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import { formatDate, formatSalary, safeHref, hostOf } from "#lib/client/format.js";
import { WORKPLACE_LABEL, jobStatusView } from "#lib/client/status.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextArea } from "@/components/ui/Field.js";
import { Badge, ErrorState, Skeleton } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import Icon from "@/components/ui/icons.js";
import { JobStatusChip, ClosedBadge, ProvenanceChip, AiJudgment, reasonProvenance, reasonText } from "@/components/Chips.js";
import StatusControl from "./StatusControl.js";

const seenSent = new Set();

function Description({ text }) {
  const [open, setOpen] = useState(false);
  const long = text.split("\n").length > 12 || text.length > 1200;
  return (
    <div>
      <p className={`pre-line break-anywhere ${!open && long ? "clamp-12" : ""}`}>{text}</p>
      {long ? (
        <Button variant="text" className="mt-1" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Show less" : "Show the full description"}
        </Button>
      ) : null}
    </div>
  );
}

/** @param {{id:string}} props */
export default function JobDetail({ id }) {
  const { status, data, error, refresh, setData } = useApi(`/api/jobs/${encodeURIComponent(id)}`);
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [notes, setNotes] = useState(null);
  const [notesBusy, setNotesBusy] = useState(false);
  const lastSave = useRef(null);
  const job = data?.job;

  useEffect(() => {
    if (!job || job.status !== "NEW" || seenSent.has(job.id)) return;
    seenSent.add(job.id);
    api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: "PATCH", body: { status: "SEEN" } })
      .then((res) => res?.job && setData((d) => ({ ...d, job: { ...d.job, ...res.job } })))
      .catch(() => seenSent.delete(job.id));
  }, [job, setData]);

  async function saveStatus(body) {
    lastSave.current = body;
    setSaving(true);
    setSaveError(null);
    try {
      await api(`/api/jobs/${encodeURIComponent(id)}`, { method: "PATCH", body });
      toast({ message: body.status ? `Moved to ${jobStatusView(body.status).label}.` : "Note added." });
      refresh();
      return true;
    } catch (err) {
      setSaveError(err);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveNotes() {
    setNotesBusy(true);
    setSaveError(null);
    try {
      await api(`/api/jobs/${encodeURIComponent(id)}`, { method: "PATCH", body: { notes: (notes ?? "").slice(0, 2000) } });
      toast({ message: "Saved ✓" });
      setData((d) => ({ ...d, job: { ...d.job, notes } }));
      setNotes(null);
    } catch (err) {
      setSaveError(err);
    } finally {
      setNotesBusy(false);
    }
  }

  if (status === "loading" && !data) return <Skeleton lines={8} height={20} />;
  if (!job) {
    return (
      <div>
        <Link href="/jobs" className="inline-flex min-h-[44px] items-center gap-1">
          <Icon name="chevronLeft" size={18} /> Jobs
        </Link>
        <ErrorState title="We couldn't load this job." error={error} onRetry={refresh} />
      </div>
    );
  }

  const p = job.posting || {};
  const href = safeHref(p.url);
  const salary = formatSalary(p);
  const events = Array.isArray(data.events) ? [...data.events].sort((a, b) => new Date(b.at) - new Date(a.at)) : [];
  const reasons = Array.isArray(job.reasons) ? job.reasons : [];
  const desc = typeof p.descriptionText === "string" ? p.descriptionText.trim() : "";
  const wp = WORKPLACE_LABEL[p.workplace];

  return (
    <article className="max-w-[860px]">
      <Link href="/jobs" className="inline-flex min-h-[44px] items-center gap-1">
        <Icon name="chevronLeft" size={18} /> Jobs
      </Link>
      <header className="mt-2">
        <div className="flex flex-wrap items-center gap-2">
          <JobStatusChip status={job.status} />
          <ClosedBadge closedAt={p.closedAt} closedReason={p.closedReason} />
          {Number.isFinite(job.score) ? <span className="text-[14px] text-muted tabular">Match {job.score}</span> : null}
          {job.band === "possible" ? <Badge tone="muted">Possible match</Badge> : null}
        </div>
        <h1 className="mt-2 text-[28px] font-semibold leading-tight break-anywhere">{p.title || "Untitled role"}</h1>
        <p className="mt-1 text-[17px]">
          <Link href={`/companies/${encodeURIComponent(job.company?.id || "")}`}>{job.company?.displayName || job.company?.name || "Company"}</Link>
        </p>
        <p className="mt-1 text-muted break-anywhere">
          {[p.locationText, wp, p.postedAt ? `Posted ${formatDate(p.postedAt)}` : p.firstSeenAt ? `First seen ${formatDate(p.firstSeenAt)}` : null].filter(Boolean).join(" · ")}
        </p>
        {salary ? <p className="mt-1">{salary}</p> : null}
        {href ? (
          <div className="mt-4">
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-accent px-4 font-semibold text-accent-fg no-underline hover:brightness-110"
            >
              <Icon name="external" size={20} />
              Open posting ↗<span className="sr-only"> (opens in a new tab)</span>
            </a>
            <p className="mt-1 text-[14px] text-muted break-anywhere">On {hostOf(href)}</p>
          </div>
        ) : null}
      </header>

      {p.closedAt ? (
        <Alert tone="neutral" className="mt-5">
          {p.closedReason === "SOURCE_INACTIVE"
            ? "We no longer check this hiring page, so we can't tell if this posting is still open."
            : `This posting was taken down on ${formatDate(p.closedAt)}. The link may no longer work.`}
        </Alert>
      ) : null}

      <section className="mt-6" aria-label="Status">
        <StatusControl current={job.status} onSave={saveStatus} busy={saving} />
        {saveError ? <ErrorAlert error={saveError} context="save" onRetry={() => (lastSave.current ? saveStatus(lastSave.current) : saveNotes())} onDismiss={() => setSaveError(null)} className="mt-3" /> : null}
      </section>

      {events.length ? (
        <section className="mt-6">
          <h2 className="mb-2 text-[20px] font-semibold">Timeline</h2>
          <ol className="space-y-3 border-l-2 border-border pl-4">
            {events.map((e, i) => (
              <li key={e.id || i}>
                <p className="font-semibold">
                  {e.from ? `${jobStatusView(e.from).label} → ` : ""}
                  {jobStatusView(e.to || e.toStatus).label}
                  <span className="ml-2 font-normal text-muted">{formatDate(e.at)}</span>
                </p>
                {e.note ? <p className="pre-line text-[15px] break-anywhere">{e.note}</p> : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <section className="mt-6">
        <h2 className="mb-2 text-[20px] font-semibold">Notes</h2>
        <TextArea label="Your notes on this job" hideLabel value={notes ?? job.notes ?? ""} onChange={(e) => setNotes(e.target.value)} maxLength={2000} minHeight={88} placeholder="Anything you want to remember about this role" />
        {notes !== null && notes !== (job.notes ?? "") ? (
          <Button className="mt-2" variant="secondary" onClick={saveNotes} loading={notesBusy}>
            Save notes
          </Button>
        ) : null}
      </section>

      {reasons.length || job.method === "AI" ? (
        <section className="mt-6">
          <h2 className="mb-2 text-[20px] font-semibold">Why it matches</h2>
          <ul className="space-y-2">
            {reasons.map((r, i) => {
              const text = reasonText(r);
              if (!text) return null;
              return (
                <li key={i} className="flex flex-wrap items-center gap-2">
                  <span className="break-anywhere">{text}</span>
                  <ProvenanceChip kind={reasonProvenance(r)} />
                </li>
              );
            })}
          </ul>
          {job.method === "AI" ? (
            <div className="mt-3">
              <AiJudgment match={job} />
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="mt-6">
        <h2 className="mb-2 text-[20px] font-semibold">Description</h2>
        {desc ? <Description text={desc} /> : <p className="text-muted">This platform doesn&apos;t share the description. Open the posting to read it.</p>}
      </section>
    </article>
  );
}
