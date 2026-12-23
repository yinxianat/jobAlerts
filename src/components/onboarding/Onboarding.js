"use client";
/**
 * Onboarding (UX §6, plan §24 flow 2): 3 skippable steps. Profile basics →
 * add the first company by link → the first check runs, then
 * "Found {n} roles, {m} match you. [Go to Today]". Finishing or skipping
 * sends PATCH /api/me {onboarded:true}; a failure there is shown with a
 * retry, never swallowed (orchestrator decision on FE-3, AHA PO-4).
 * Owner decision 2026-12-23: skipping or default finish lands on /mall (the
 * Skill Mall is the home); "Go to Today" buttons still route to /today so
 * first-check results stay reachable.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { foundLine } from "#lib/client/today-copy.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import Alert from "@/components/ui/Alert.js";
import WorkProgress from "@/components/WorkProgress.js";
import ProfileFields from "@/components/profile/ProfileFields.js";
import { toBody, toForm } from "@/components/profile/profileShape.js";
import AddByLink from "@/components/companies/AddByLink.js";
import { useUser } from "@/components/app/UserContext.js";

function Steps({ step }) {
  return (
    <ol className="mb-6 flex gap-2" aria-label="Setup steps">
      {[1, 2, 3].map((n) => (
        <li key={n} aria-current={n === step ? "step" : undefined} className={`h-1.5 flex-1 rounded-full ${n <= step ? "bg-accent" : "bg-border"}`}>
          <span className="sr-only">
            Step {n} of 3{n === step ? " (current)" : n < step ? " (done)" : ""}
          </span>
        </li>
      ))}
    </ol>
  );
}

export default function Onboarding() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [form, setFormState] = useState(() => toForm(null));
  // Once the user edits a field, a late /api/profile response must not replace their input
  // (found in round 3: on a slow phone the load landed after the typed title and wiped it).
  const edited = useRef(false);
  const setForm = (next) => {
    edited.current = true;
    setFormState(next);
  };
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [added, setAdded] = useState(null);
  const [run, setRun] = useState(null);
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState(null);
  const { setUser } = useUser();

  async function finish(dest = "/mall") {
    setFinishing(true);
    setFinishError(null);
    try {
      const res = await api("/api/me", { method: "PATCH", body: { onboarded: true } });
      setUser(res?.user || { onboardedAt: new Date().toISOString() });
      router.push(dest);
    } catch (err) {
      setFinishError(err);
      setFinishing(false);
    }
  }
  const goToToday = () => finish("/today");

  const finishAlert = finishError ? (
    <ErrorAlert error={finishError} context="save" onRetry={() => finish()} title="We couldn't finish setup." className="mt-5" />
  ) : null;

  useEffect(() => {
    api("/api/profile")
      .then((d) => {
        if (d?.profile && !edited.current) setFormState(toForm(d.profile));
      })
      .catch(() => {});
  }, []);

  async function saveProfile() {
    setSaving(true);
    setError(null);
    try {
      await api("/api/profile", { method: "PUT", body: toBody(form) });
      setStep(2);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  const skip = (
    <Button variant="text" onClick={() => finish()} loading={finishing}>
      Skip setup
    </Button>
  );

  if (step === 1) {
    return (
      <div>
        <Steps step={1} />
        <h1 className="text-[28px] font-semibold">What roles are you looking for?</h1>
        <p className="mt-1 mb-6 text-muted">You can change this any time in Profile.</p>
        <ProfileFields form={form} setForm={setForm} basic />
        {error ? <ErrorAlert error={error} context="save" onRetry={saveProfile} className="mt-5" /> : null}
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button onClick={saveProfile} loading={saving}>
            Next
          </Button>
          <Button variant="secondary" onClick={() => setStep(2)}>
            Skip this step
          </Button>
          {skip}
        </div>
        {finishAlert}
      </div>
    );
  }

  if (step === 2) {
    return (
      <div>
        <Steps step={2} />
        <h1 className="text-[28px] font-semibold">Add a company to watch.</h1>
        <p className="mt-1 mb-6 text-muted">We check its hiring page every morning at 6:00 AM Pacific.</p>
        <AddByLink
          onDone={(res) => {
            setAdded(res);
            setStep(3);
          }}
        />
        <div className="mt-6 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setStep(1)}>
            Back
          </Button>
          {skip}
        </div>
        {finishAlert}
      </div>
    );
  }

  const runId = added?.firstCheckRunId;
  return (
    <div>
      <Steps step={3} />
      <h1 className="text-[28px] font-semibold">Your first check is running.</h1>
      <div className="mt-6">
        {runId && !run ? (
          <WorkProgress
            key={runId}
            id={runId}
            kind="run"
            label="Checking hiring pages"
            expectedSeconds={[20, 60]}
            describe={(r) => (r && Number.isFinite(r.sourcesTotal) ? `Checking now… ${r.sourcesDone ?? 0} of ${r.sourcesTotal}` : "")}
            onDone={setRun}
            onRetry={finish}
          />
        ) : null}
        {run ? (
          <Alert tone={run.status === "FAILED" ? "warning" : "success"} action={{ label: "Go to Today", onClick: goToToday, disabled: finishing }}>
            {run.status === "FAILED"
              ? "The first check couldn't finish. Today shows what went wrong and how to fix it."
              : foundLine(run)}
          </Alert>
        ) : null}
        {!runId ? (
          <Alert tone="info" action={{ label: "Go to Today", onClick: goToToday, disabled: finishing }}>
            Your company was added. The first check will show on Today.
          </Alert>
        ) : null}
        {runId && !run ? (
          <Button variant="text" className="mt-3" onClick={goToToday} loading={finishing}>
            Go to Today now
          </Button>
        ) : null}
        {finishAlert}
      </div>
    </div>
  );
}
