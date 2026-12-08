"use client";
/**
 * "Find fresh link" (UX §9.3, Brief V1-19, F3): offered only on BROKEN, OUTDATED,
 * PLATFORM_CHANGED and NEEDS_BROWSER pages. POST /api/sources/:id/relink → WorkProgress
 * ("usually under a minute", "taking longer" at 90 s) → candidate pages → confirming one
 * replaces the page through the normal Replace route (POST /api/sources/:id/replace).
 * Model text (`reason`) is React text only; links come only from verified URL fields.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { describeError } from "#lib/client/errors.js";
import { pageView, researchStageLine, RESEARCH_EXPECTED_TEXT, RESEARCH_SLOW_MS } from "#lib/client/research.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import WorkProgress from "@/components/WorkProgress.js";
import { ProvenanceChip } from "@/components/Chips.js";
import { PageFacts } from "./SearchByName.js";

/**
 * @param {{sourceId:string, onReplaced:() => void, onPaste:() => void, onClose:() => void}} props
 *   onPaste: switch to the manual "Edit link" form
 */
export default function FindFreshLink({ sourceId, onReplaced, onPaste, onClose }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [workId, setWorkId] = useState(null);
  const [startError, setStartError] = useState(null);
  const [workError, setWorkError] = useState(null);
  const [result, setResult] = useState(null);
  const [picking, setPicking] = useState(null);
  const [pickError, setPickError] = useState(null);
  const id = encodeURIComponent(sourceId);

  async function start() {
    setBusy(true);
    setStartError(null);
    setWorkError(null);
    setResult(null);
    setPickError(null);
    try {
      const res = await api(`/api/sources/${id}/relink`, { method: "POST", body: {} });
      setWorkId(res.workItemId);
    } catch (err) {
      setStartError(err);
    } finally {
      setBusy(false);
    }
  }

  async function use(probeWorkItemId) {
    setPicking(probeWorkItemId);
    setPickError(null);
    try {
      await api(`/api/sources/${id}/replace`, { method: "POST", body: { probeWorkItemId } });
      onReplaced();
    } catch (err) {
      setPickError(err);
    } finally {
      setPicking(null);
    }
  }

  const pasteAction = { label: "Paste a link instead", onClick: onPaste };
  const candidates = Array.isArray(result?.candidates) ? result.candidates.map((c) => ({ raw: c, v: pageView(c) })) : [];
  const verified = candidates.filter((c) => c.v.verified);
  const greyed = candidates.filter((c) => !c.v.verified);
  const openOther = pickError?.data?.companyId ? () => router.push(`/companies/${encodeURIComponent(pickError.data.companyId)}`) : undefined;

  return (
    <div className="mt-3 rounded-md border border-border bg-surface-2 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">Find a fresh link for this page</p>
        <Button variant="text" onClick={onClose}>
          Close
        </Button>
      </div>

      {!workId && !result && !startError && !workError ? (
        <div>
          <p className="text-[15px]">We&apos;ll search the web for this company&apos;s current hiring page and check each one we find. It usually takes under a minute and uses some of today&apos;s AI allowance.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={start} loading={busy}>
              Search for a fresh link
            </Button>
            <Button variant="text" onClick={onPaste}>
              Paste a link instead
            </Button>
          </div>
        </div>
      ) : null}

      {startError ? <ErrorAlert error={startError} context="relink" onRetry={start} onDismiss={() => setStartError(null)} extraActions={[pasteAction]} /> : null}

      {workId ? (
        <WorkProgress
          key={workId}
          id={workId}
          label="Looking for a fresh link"
          expectedText={RESEARCH_EXPECTED_TEXT}
          slowAfterMs={RESEARCH_SLOW_MS}
          describe={(w) => researchStageLine(w?.progress)}
          onDone={(r) => {
            setWorkId(null);
            setResult(r || { candidates: [], foundNothing: true });
          }}
          onFailed={(err) => {
            setWorkId(null);
            setWorkError(err);
          }}
          onCancelled={() => setWorkId(null)}
        />
      ) : null}

      {workError ? <ErrorAlert error={workError} context="relink" onRetry={start} onDismiss={() => setWorkError(null)} extraActions={[pasteAction]} /> : null}

      {result ? (
        <div className="space-y-3">
          {result.incomplete ? (
            <Alert tone="neutral" compact>
              Results may be incomplete. Some pages couldn&apos;t be read.
            </Alert>
          ) : null}
          {result.foundNothing || verified.length === 0 ? (
            <Alert tone="info" action={pasteAction} secondaryAction={{ label: "Search again", onClick: start }}>
              {describeError({ code: "research_found_nothing" }).message}
            </Alert>
          ) : null}
          {verified.length ? (
            <ul className="space-y-2">
              {verified.map(({ v }) => (
                <li key={v.probeWorkItemId} className="rounded-md border border-border bg-surface p-3">
                  <PageFacts page={v} />
                  {v.reason ? (
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-[14px] text-muted">
                      <ProvenanceChip kind="ai_judgment" />
                      <span className="pre-line break-anywhere">{v.reason}</span>
                    </p>
                  ) : null}
                  <div className="mt-2">
                    <Button onClick={() => use(v.probeWorkItemId)} loading={picking === v.probeWorkItemId} disabled={Boolean(picking) && picking !== v.probeWorkItemId}>
                      Use this page
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          {greyed.length ? (
            <ul className="space-y-2" aria-label="Pages we couldn't verify">
              {greyed.map(({ v }, i) => (
                <li key={`g${i}`} className="rounded-md border border-dashed border-border p-3 text-muted">
                  <PageFacts page={v} />
                  <p className="mt-1 text-[14px]">{v.unverifiedText}</p>
                </li>
              ))}
            </ul>
          ) : null}
          {pickError ? <ErrorAlert error={pickError} context="save" onRetry={() => setPickError(null)} onDismiss={() => setPickError(null)} handlers={{ open_existing: openOther }} /> : null}
        </div>
      ) : null}
    </div>
  );
}
