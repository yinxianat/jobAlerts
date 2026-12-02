"use client";
/**
 * Live countdown text and the "Try again" button that waits for it.
 * Adapted from AhaReading src/components/ui/Countdown.js on 2026-11-27.
 * Screen readers hear the start and the end only, never every second.
 */
import { useEffect, useRef } from "react";
import { useCountdown, useOnline } from "#lib/client/hooks.js";
import { formatWait } from "#lib/client/errors.js";
import { announce } from "./announce.js";
import Button from "./Button.js";

/**
 * @param {{seconds:number, onDone?:() => void}} props
 */
export default function Countdown({ seconds, onDone }) {
  const left = useCountdown(seconds);
  const done = useRef(false);
  useEffect(() => {
    if (left === 0 && seconds > 0 && !done.current) {
      done.current = true;
      announce("You can try again now");
      onDone?.();
    }
  }, [left, seconds, onDone]);
  return (
    <span aria-hidden="true" className="font-semibold tabular">
      {formatWait(left)}
    </span>
  );
}

/**
 * Disabled with "Try again in 45s" until the wait is over. Never auto-fires.
 * With `waitForOnline` it also waits for connectivity.
 * @param {{retryAfter?:number|null, onRetry:() => void, label?:string, waitForOnline?:boolean, resetKey?:any, variant?:string, loading?:boolean}} props
 */
export function RetryButton({ retryAfter, onRetry, label = "Try again", waitForOnline = false, resetKey, variant = "secondary", loading }) {
  const left = useCountdown(retryAfter || 0, resetKey);
  const online = useOnline();
  const blocked = waitForOnline && !online;
  return (
    <Button variant={variant} onClick={onRetry} disabled={left > 0 || blocked} loading={loading}>
      {left > 0 ? `${label} in ${formatWait(left)}` : label}
    </Button>
  );
}
