"use client";
/**
 * Inline alert for an ApiError (UX §4.6): copy and recovery from
 * src/lib/client/errors.js, a live countdown for waits, and the recovery
 * button. "If the user sees red, they also see a button" (UX principle 2):
 * when the caller gives no handler for the recovery, a Try again or Dismiss
 * is still offered.
 */
import { useMemo } from "react";
import { describeError, formatWait } from "#lib/client/errors.js";
import { loginUrl } from "#lib/client/next-path.js";
import Alert from "./Alert.js";
import Countdown, { RetryButton } from "./Countdown.js";
import Button from "./Button.js";

function here() {
  if (typeof window === "undefined") return "/today";
  return window.location.pathname + window.location.search;
}

/**
 * @param {object} props
 * @param {any} props.error ApiError or {code, message}
 * @param {string} [props.context] errors.js context
 * @param {() => void} [props.onRetry]
 * @param {() => void} [props.onDismiss]
 * @param {Object<string, (() => void)|string>} [props.handlers] recovery kind → handler or href
 *   (new_link, new_code, verify_again, open_existing, add_anyway, reset_password, back)
 * @param {Array<{label:string, onClick?:() => void, href?:string}>} [props.extraActions]
 * @param {string} [props.title]
 * @param {boolean} [props.compact]
 */
export default function ErrorAlert({ error, context, onRetry, onDismiss, handlers = {}, extraActions = [], title, compact, className = "" }) {
  const view = useMemo(() => describeError(error, context), [error, context]);
  const parts = view.message.split("{countdown}");
  const spoken = view.message.replace("{countdown}", view.retryAfter ? formatWait(view.retryAfter) : "a moment");

  const buttons = [];
  const r = view.recovery;
  const custom = handlers[r];
  if (r === "retry" || r === "reload") {
    const fn = onRetry || (r === "reload" ? () => window.location.reload() : null);
    if (fn) buttons.push(<RetryButton key="retry" retryAfter={view.retryAfter} waitForOnline={view.waitForOnline} onRetry={fn} resetKey={error} label={view.actionLabel} />);
  } else if (r === "signin" || r === "signin_plain") {
    const href = typeof custom === "string" ? custom : r === "signin" ? loginUrl(here(), { reason: "expired" }) : "/login";
    buttons.push(<Button key="signin" variant="secondary" href={href}>{view.actionLabel}</Button>);
  } else if (r === "back" && !custom) {
    buttons.push(<Button key="back" variant="secondary" onClick={() => window.history.back()}>{view.actionLabel}</Button>);
  } else if (r === "dismiss" && onDismiss) {
    buttons.push(<Button key="dismiss" variant="secondary" onClick={onDismiss}>{view.actionLabel}</Button>);
  } else if (custom && view.actionLabel) {
    buttons.push(
      typeof custom === "string" ? (
        <Button key={r} variant="secondary" href={custom}>{view.actionLabel}</Button>
      ) : (
        <Button key={r} variant="secondary" onClick={custom}>{view.actionLabel}</Button>
      )
    );
  }
  // Never red without a button: fall back to Try again (or nothing for "edit"/"later",
  // where the form or the caller's own actions are the way out).
  if (buttons.length === 0 && r !== "edit" && r !== "later" && onRetry) {
    buttons.push(<Button key="fallback" variant="secondary" onClick={onRetry}>Try again</Button>);
  }

  return (
    <Alert tone={view.tone} compact={compact} onDismiss={onDismiss} className={className} role="alert" title={title}>
      <p>
        {parts.length === 1 ? (
          view.message
        ) : (
          <>
            <span aria-hidden="true">
              {parts[0]}
              <Countdown key={String(error?.retryAfter)} seconds={view.retryAfter || 0} />
              {parts[1]}
            </span>
            <span className="sr-only">{spoken}</span>
          </>
        )}
      </p>
      {buttons.length || extraActions.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {buttons}
          {extraActions.map((a) => (
            <Button key={a.label} variant="text" onClick={a.onClick} href={a.href}>
              {a.label}
            </Button>
          ))}
        </div>
      ) : null}
    </Alert>
  );
}
