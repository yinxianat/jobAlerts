"use client";
/**
 * "Paste a link" (UX §9.2, plan §8.2): URL → [Check this page] → probe work
 * item (WorkProgress) → result card → [Add {name}]. Probe errors use the
 * §25 E6/E7 copy. SmartRecruiters `not_found_or_empty` and a 0-job board
 * offer "Add anyway". In `replace` mode the probe replaces one hiring page
 * (POST /api/sources/:id/replace) instead of adding a company. In `addTo`
 * mode (R2-12, plan §8.3) it adds another hiring page to a company the user
 * already watches (POST /api/companies/:id/sources).
 * Copy follows the PO round-1 report (R2-15): no ATS knowledge needed.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { describeError, PROBE_SUPPORTED_SITES, PROBE_TIP } from "#lib/client/errors.js";
import { urlProblem, normalizeUrlInput } from "#lib/client/validate.js";
import { PLATFORM_LABEL } from "#lib/client/status.js";
import { TextField } from "@/components/ui/Field.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import WorkProgress from "@/components/WorkProgress.js";
import Icon from "@/components/ui/icons.js";

/**
 * @param {object} props
 * @param {(res:any) => void} props.onDone add: {company, source, watch, firstCheckRunId, matchWorkItemId}; replace: route response
 * @param {{sourceId:string}} [props.replace]
 * @param {{companyId:string, companyName?:string}} [props.addTo] add a hiring page to this watched company
 */
export default function AddByLink({ onDone, replace, addTo }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [urlError, setUrlError] = useState(null);
  const [workId, setWorkId] = useState(null);
  const [probe, setProbe] = useState(null); // result object
  const [probeError, setProbeError] = useState(null);
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState(null);
  const [existing, setExisting] = useState(null);
  // The probe's work id must survive into add(); workId is cleared when the probe finishes.
  const [lastWorkId, setLastWorkId] = useState(null);

  function reset() {
    setWorkId(null);
    setProbe(null);
    setProbeError(null);
    setAddError(null);
    setExisting(null);
  }

  async function check(e) {
    e?.preventDefault();
    const problem = urlProblem(url);
    setUrlError(problem);
    reset();
    if (problem) return;
    setBusy(true);
    try {
      const res = await api("/api/sources/probe", { method: "POST", body: { url: normalizeUrlInput(url) } });
      setWorkId(res.workItemId);
      setLastWorkId(res.workItemId);
    } catch (err) {
      if (err.field === "url") setUrlError(err.message || describeError(err, "probe").message);
      else setProbeError(err);
    } finally {
      setBusy(false);
    }
  }

  function onProbeDone(result) {
    setWorkId(null);
    if (result && result.ok === false) {
      setProbeError({ code: result.errorCode || "not_a_job_board", message: result.message || "" });
      return;
    }
    setProbe(result || {});
    setName(result?.companyNameGuess || "");
  }

  async function add({ anyway = false } = {}) {
    setBusy(true);
    setAddError(null);
    setExisting(null);
    const probeWorkItemId = lastWorkId;
    try {
      let res;
      if (replace) {
        res = await api(`/api/sources/${encodeURIComponent(replace.sourceId)}/replace`, { method: "POST", body: { probeWorkItemId } });
      } else if (addTo) {
        res = await api(`/api/companies/${encodeURIComponent(addTo.companyId)}/sources`, {
          method: "POST",
          body: { probeWorkItemId, ...(label.trim() ? { label: label.trim().slice(0, 80) } : {}), ...(anyway ? { addAnyway: true } : {}) },
        });
      } else {
        res = await api("/api/companies", {
          method: "POST",
          body: { probeWorkItemId, ...(name.trim() ? { companyName: name.trim().slice(0, 120) } : {}), ...(label.trim() ? { label: label.trim().slice(0, 80) } : {}), ...(anyway ? { addAnyway: true } : {}) },
        });
      }
      onDone?.(res);
    } catch (err) {
      if (err.code === "already_watching") setExisting({ companyId: err.data?.companyId, name: name || probe?.companyNameGuess });
      else setAddError(err);
    } finally {
      setBusy(false);
    }
  }

  const anywayAllowed = probeError?.code === "not_found_or_empty";
  const openExisting = (companyId) => (companyId ? () => router.push(`/companies/${encodeURIComponent(companyId)}`) : undefined);
  const fieldHelper = addTo?.companyName
    ? `Paste the page where ${addTo.companyName} lists its open jobs.`
    : "Paste the company's careers page, or the page that lists their open roles.";
  const count = Number.isFinite(probe?.jobCount) ? probe.jobCount : null;
  const titles = Array.isArray(probe?.sampleTitles) ? probe.sampleTitles.filter((t) => typeof t === "string").slice(0, 3) : [];
  const displayName = name.trim() || probe?.companyNameGuess || "this company";

  return (
    <div>
      <form onSubmit={check} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <TextField
          className="min-w-0 flex-1"
          label={replace ? "New hiring page link" : addTo ? "Another hiring page link" : "Hiring page link"}
          type="url"
          inputMode="url"
          autoComplete="url"
          placeholder="https://www.acme.com/careers"
          maxLength={2048}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          error={urlError}
          helper={fieldHelper}
        />
        <Button type="submit" className="sm:mt-[26px]" loading={busy && !probe} disabled={Boolean(workId)}>
          Check this page
        </Button>
      </form>
      <p className="mt-2 text-[14px] text-muted">
        {PROBE_SUPPORTED_SITES} <strong className="font-semibold">Tip:</strong> {PROBE_TIP.replace(/^Tip: /, "")}
      </p>

      <div className="mt-4 space-y-3">
        {workId ? (
          <WorkProgress
            key={workId}
            id={workId}
            label="Checking this page"
            expectedSeconds={[5, 15]}
            onDone={onProbeDone}
            onFailed={(err) => {
              setWorkId(null);
              setProbeError(err);
            }}
            onCancelled={() => setWorkId(null)}
            onRetry={check}
          />
        ) : null}

        {probeError ? (
          anywayAllowed && !replace ? (
            <Alert tone="warning" action={{ label: "Add anyway", onClick: () => add({ anyway: true }) }} secondaryAction={{ label: "Check another link", onClick: reset }}>
              {describeError(probeError, "probe").message}
            </Alert>
          ) : (
            <ErrorAlert error={probeError} context="probe" onRetry={check} onDismiss={() => setProbeError(null)} handlers={{ open_existing: openExisting(probeError?.data?.companyId) }} />
          )
        ) : null}

        {probe ? (
          <div className="rounded-md border border-border bg-surface p-4 shadow-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Icon name="check" size={18} className="text-success" />
              <span className="break-anywhere">
                Found <strong>{probe.companyNameGuess || "this company"}</strong>&apos;s job list
                {PLATFORM_LABEL[probe.platform] || probe.platform ? ` (hosted on ${PLATFORM_LABEL[probe.platform] || probe.platform})` : ""}
              </span>
              {count != null ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {count} open {count === 1 ? "role" : "roles"}
                  </span>
                </>
              ) : null}
            </p>
            {titles.length ? <p className="mt-1 text-[15px] text-muted break-anywhere">e.g. {titles.join(", ")}</p> : null}
            {count === 0 ? <p className="mt-2 text-[15px]">No open roles right now. We&apos;ll keep checking.</p> : null}
            {addTo ? (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <TextField label="Label for this page (optional)" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="Corporate careers" />
              </div>
            ) : !replace ? (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <TextField label="Company name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} helper="Only you see this name." />
                <TextField label="Label for this page (optional)" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="Corporate careers" />
              </div>
            ) : null}
            {addError ? <ErrorAlert error={addError} context="add_company" onRetry={() => add()} handlers={{ open_existing: openExisting(addError?.data?.companyId) }} className="mt-3" /> : null}
            {existing ? (
              <Alert tone="info" className="mt-3" action={existing.companyId ? { label: "Open", href: `/companies/${encodeURIComponent(existing.companyId)}` } : undefined}>
                {describeError({ code: "already_watching", data: { company: existing.name } }).message}
              </Alert>
            ) : null}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button loading={busy} onClick={() => add({ anyway: count === 0 })}>
                {replace ? "Use this page" : count === 0 ? "Add anyway" : addTo ? "Add this hiring page" : `Add ${displayName}`}
              </Button>
              <Button variant="text" onClick={reset} disabled={busy}>
                Check another link
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
