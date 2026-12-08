"use client";
/**
 * WorkProgress (UX §4.4): polls GET /api/work/:id (or /api/check-runs/:id)
 * every 2 s, says how long it usually takes, offers Cancel, switches to
 * "Taking longer than usual" after 2× the expected time, and shows the
 * API's error plus Try again on failure. Polite live region (UX §17).
 */
import { useEffect, useRef, useState } from "react";
import { pollWork, pollCheckRun, cancelWork } from "#lib/client/poll.js";
import { useNow } from "#lib/client/hooks.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";

function stepLine(progress) {
  if (!progress || typeof progress !== "object") return "";
  const msg = typeof progress.message === "string" ? progress.message : typeof progress.label === "string" ? progress.label : "";
  if (Number.isFinite(progress.step) && Number.isFinite(progress.total) && progress.total > 1) {
    return `Step ${progress.step} of ${progress.total}${msg ? `: ${msg}` : ""}`;
  }
  return msg;
}

/**
 * @param {object} props
 * @param {string} props.id work item id (kind "work") or check run id (kind "run")
 * @param {"work"|"run"} [props.kind]
 * @param {string} props.label "Checking this page"
 * @param {[number, number]} [props.expectedSeconds] e.g. [20, 40] → "usually 20–40 seconds"
 * @param {(value:any) => void} [props.onDone] DONE (work) / final run
 * @param {(error:{code:string,message:string}) => void} [props.onFailed]
 * @param {() => void} [props.onRetry] shown with the failure
 * @param {() => void} [props.onCancelled]
 * @param {boolean} [props.cancellable]
 * @param {(value:any) => string} [props.describe] custom progress line (runs: "{done} of {total}")
 * @param {string} [props.expectedText] replaces "usually {lo}–{hi} seconds" (research: "usually under a minute")
 * @param {number} [props.slowAfterMs] when "Taking longer than usual" shows (default 2× the upper expected time)
 * @param {string} [props.errorContext] errors.js context for the failure alert
 * @param {any[]} [props.extraActions] extra buttons on the failure alert
 */
export default function WorkProgress({ id, kind = "work", label, expectedSeconds = [20, 40], onDone, onFailed, onRetry, onCancelled, cancellable = true, describe, expectedText, slowAfterMs, errorContext = "work", extraActions }) {
  const [value, setValue] = useState(null);
  const [failure, setFailure] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  // Callers remount with key={id} for a new item, so this is the start time.
  const [startedAt] = useState(() => Date.now());
  const now = useNow(1000);
  const callbacks = useRef({ onDone, onFailed, onCancelled });
  useEffect(() => {
    callbacks.current = { onDone, onFailed, onCancelled };
  }, [onDone, onFailed, onCancelled]);

  useEffect(() => {
    if (!id) return undefined;
    const controller = new AbortController();
    const poller = kind === "run" ? pollCheckRun : pollWork;
    poller(id, { signal: controller.signal, onUpdate: setValue })
      .then((final) => {
        if (kind === "run") {
          callbacks.current.onDone?.(final);
          return;
        }
        if (final.status === "DONE") callbacks.current.onDone?.(final.result, final);
        else if (final.status === "CANCELLED") callbacks.current.onCancelled?.();
        else {
          const err = { code: final.error?.code || "work_failed", message: final.error?.message || "" };
          setFailure(err);
          callbacks.current.onFailed?.(err);
        }
      })
      .catch((err) => {
        if (err?.code === "aborted") return;
        setFailure(err);
        callbacks.current.onFailed?.(err);
      });
    return () => controller.abort();
  }, [id, kind]);

  if (failure) {
    return <ErrorAlert error={failure} context={errorContext} onRetry={onRetry} extraActions={extraActions} />;
  }

  const [lo, hi] = expectedSeconds;
  const elapsed = Math.max(0, (now - startedAt) / 1000);
  const slow = slowAfterMs ? elapsed * 1000 >= slowAfterMs : elapsed > hi * 2;
  const line = describe ? describe(value) : stepLine(value?.progress);
  return (
    <div className="rounded-md border border-border bg-surface p-4" role="status" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 font-semibold">
          <span className="spinner text-accent" aria-hidden="true" />
          <span className="min-w-0 break-anywhere">
            {label}… <span className="font-normal text-muted">{expectedText || `usually ${lo === hi ? lo : `${lo}–${hi}`} seconds`}</span>
          </span>
        </p>
        {cancellable && kind === "work" ? (
          <Button
            variant="secondary"
            loading={cancelling}
            onClick={async () => {
              setCancelling(true);
              await cancelWork(id);
            }}
          >
            Cancel
          </Button>
        ) : null}
      </div>
      {line ? <p className="mt-1 pl-6 text-[14px] text-muted">{line}</p> : null}
      {slow ? <p className="mt-2 pl-6 text-[14px]">Taking longer than usual. You can leave this page; we&apos;ll keep going.</p> : null}
    </div>
  );
}
