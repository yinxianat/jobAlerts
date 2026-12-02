"use client";
/**
 * "Checking now… {done} of {total}" while a check run is in progress (UX §7,
 * plan §10.2). Polls the run and tells the parent when it finishes.
 *
 * Never stuck (R2-5, PO-4):
 * - "You can leave this page. The check keeps running." from the start;
 *   "Taking longer than usual." after 2 minutes.
 * - When the server says the run is `stalled`, or after the 10-minute poll
 *   ceiling: "This check is taking much longer than usual. [Check now]".
 * - When polling fails: the error and [Try again] (restarts polling).
 */
import { useEffect, useRef, useState } from "react";
import { pollCheckRun, RUN_SLOW_AFTER_MS } from "#lib/client/poll.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";

export const STUCK_COPY = "This check is taking much longer than usual.";

/**
 * @param {{runId:string, initial?:{sourcesDone?:number, sourcesTotal?:number}|null, onFinished:(run:any) => void, onStuck?:() => void, onCheckNow?:() => void, checkNowBusy?:boolean}} props
 */
export default function RunBanner({ runId, initial, onFinished, onStuck, onCheckNow, checkNowBusy = false }) {
  const [run, setRun] = useState(initial || null);
  const [phase, setPhase] = useState("polling"); // polling | stuck | error
  const [error, setError] = useState(null);
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const cb = useRef(onFinished);
  const stuckCb = useRef(onStuck);
  useEffect(() => {
    cb.current = onFinished;
    stuckCb.current = onStuck;
  }, [onFinished, onStuck]);
  useEffect(() => {
    const controller = new AbortController();
    const slowTimer = setTimeout(() => setSlow(true), RUN_SLOW_AFTER_MS);
    pollCheckRun(runId, { signal: controller.signal, onUpdate: setRun })
      .then((final) => cb.current?.(final))
      .catch((err) => {
        if (err?.code === "aborted") return;
        if (err?.code === "poll_ceiling" || err?.code === "poll_stalled") {
          setPhase("stuck");
          stuckCb.current?.();
          return;
        }
        setError(err);
        setPhase("error");
      });
    return () => {
      clearTimeout(slowTimer);
      controller.abort();
    };
  }, [runId, attempt]);

  function retryPolling() {
    setError(null);
    setPhase("polling");
    setAttempt((a) => a + 1);
  }

  if (phase === "stuck") {
    return (
      <Alert tone="warning" action={onCheckNow ? { label: "Check now", onClick: onCheckNow, disabled: checkNowBusy } : { label: "Refresh", onClick: retryPolling }}>
        {STUCK_COPY}
      </Alert>
    );
  }
  if (phase === "error") {
    return <ErrorAlert error={error} context="load" title="We couldn't get this check's progress." onRetry={retryPolling} compact />;
  }
  const done = run?.sourcesDone ?? 0;
  const total = run?.sourcesTotal;
  return (
    <div role="status" aria-live="polite">
      <p className="flex items-center gap-2">
        <span className="spinner text-accent" aria-hidden="true" />
        {Number.isFinite(total) ? `Checking now… ${done} of ${total}` : "Checking now…"}
      </p>
      <p className="pl-6 text-[14px] text-muted">
        You can leave this page. The check keeps running.{slow ? " Taking longer than usual." : ""}
      </p>
    </div>
  );
}
