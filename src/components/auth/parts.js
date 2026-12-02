"use client";
/**
 * Shared auth form pieces: the password field with Show toggle and a live
 * strength hint, the 6-digit code input, and the resend link with its
 * 45 s cool-down (UX §5.1).
 */
import { forwardRef, useId, useState } from "react";
import { passwordStrength } from "#lib/client/validate.js";
import { useCountdown } from "#lib/client/hooks.js";
import Button from "@/components/ui/Button.js";

const inputBase =
  "w-full min-h-[44px] rounded-sm border bg-surface px-3 py-2 text-[16px] text-text placeholder:text-muted focus:outline-none focus:border-accent focus-visible:shadow-[var(--focus)]";

const STRENGTH_TONE = ["text-danger", "text-danger", "text-warning", "text-success"];

/**
 * @param {{label:string, value:string, onChange:(e:any) => void, error?:string|null, helper?:string, showStrength?:boolean, autoComplete?:string, name?:string}} props
 */
export const PasswordField = forwardRef(function PasswordField({ label, value, onChange, error, helper, showStrength = false, autoComplete = "current-password", name = "password" }, ref) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const strength = showStrength ? passwordStrength(value) : null;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[14px] font-semibold">
        {label}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={id}
          name={name}
          type={shown ? "text" : "password"}
          value={value}
          onChange={onChange}
          autoComplete={autoComplete}
          maxLength={200}
          className={`${inputBase} pr-[76px] ${error ? "border-danger" : "border-border"}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-help`}
        />
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-pressed={shown}
          aria-label={shown ? "Hide password" : "Show password"}
          className="absolute inset-y-0 right-0 min-w-[64px] rounded-r-sm px-3 text-[14px] font-semibold text-accent"
        >
          {shown ? "Hide" : "Show"}
        </button>
      </div>
      <div id={`${id}-help`} className="mt-1 text-[14px]">
        {error ? <p className="text-danger">{error}</p> : helper ? <p className="text-muted">{helper}</p> : null}
        {strength && strength.label ? (
          <p className={STRENGTH_TONE[strength.level]} aria-live="polite">
            Strength: {strength.label}
          </p>
        ) : null}
      </div>
    </div>
  );
});

/**
 * One input for the 6-digit code (UX §5.2).
 * @param {{value:string, onChange:(v:string) => void, error?:string|null, length?:number}} props
 */
export function CodeInput({ value, onChange, error, length = 6 }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[14px] font-semibold">
        Enter the {length}-digit code from the email
      </label>
      <input
        id={id}
        name="code"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, length))}
        autoComplete="one-time-code"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={length}
        className={`${inputBase} text-center text-[22px] tracking-[0.4em] tabular ${error ? "border-danger" : "border-border"}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
      />
      {error ? (
        <p id={`${id}-err`} className="mt-1 text-[14px] text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * "Didn't get it? [Resend] (available in 0:45)".
 * @param {{onResend:() => Promise<void>|void, cooldown?:number, resetKey?:any}} props
 */
export function ResendLine({ onResend, cooldown = 45, resetKey }) {
  const left = useCountdown(cooldown, resetKey);
  const [busy, setBusy] = useState(false);
  return (
    <p className="mt-4 flex flex-wrap items-center gap-1 text-[15px] text-muted">
      Didn&apos;t get it?
      <Button
        variant="text"
        disabled={left > 0}
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onResend();
          } finally {
            setBusy(false);
          }
        }}
      >
        Resend
      </Button>
      {left > 0 ? <span className="tabular">(available in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")})</span> : null}
    </p>
  );
}
