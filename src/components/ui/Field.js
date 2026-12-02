"use client";
/**
 * Adapted from AhaReading src/components/ui/Field.js on 2026-11-27.
 * Labelled inputs with helper/error text wired through aria-describedby.
 */
import { forwardRef, useId, useLayoutEffect, useRef } from "react";

const inputBase =
  "w-full min-h-[44px] rounded-sm border bg-surface px-3 py-2 text-[16px] text-text placeholder:text-muted " +
  "focus:outline-none focus:border-accent focus-visible:shadow-[var(--focus)] disabled:opacity-60";

function Help({ id, error, helper, counter }) {
  if (!error && !helper && !counter) return null;
  return (
    <div className="mt-1 flex items-start justify-between gap-3 text-[14px]">
      <p id={id} className={`min-w-0 break-anywhere ${error ? "text-danger" : "text-muted"}`}>
        {error || helper}
      </p>
      {counter ? <span className={`flex-none tabular-nums ${counter.over ? "text-danger" : "text-muted"}`}>{counter.text}</span> : null}
    </div>
  );
}

/**
 * @param {{label:string, error?:string, helper?:string, counter?:{text:string,over?:boolean}, hideLabel?:boolean}} props
 */
export const TextField = forwardRef(function TextField(
  { label, error, helper, counter, hideLabel = false, id: idProp, className = "", ...rest },
  ref
) {
  const autoId = useId();
  const id = idProp || autoId;
  const helpId = `${id}-help`;
  return (
    <div className={className}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "mb-1 block text-[14px] font-semibold"}>
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        className={`${inputBase} ${error ? "border-danger" : "border-border"}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || helper ? helpId : undefined}
        {...rest}
      />
      <Help id={helpId} error={error} helper={helper} counter={counter} />
    </div>
  );
});

/**
 * Auto-growing textarea.
 * @param {{label:string, error?:string, helper?:string, counter?:{text:string,over?:boolean}, minHeight?:number, maxHeightVh?:number}} props
 */
export const TextArea = forwardRef(function TextArea(
  { label, error, helper, counter, hideLabel = false, id: idProp, className = "", minHeight = 96, maxHeightVh = 50, value, ...rest },
  ref
) {
  const autoId = useId();
  const id = idProp || autoId;
  const helpId = `${id}-help`;
  const innerRef = useRef(null);
  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = (window.innerHeight * maxHeightVh) / 100;
    el.style.height = `${Math.min(Math.max(el.scrollHeight, minHeight), max)}px`;
  }, [value, minHeight, maxHeightVh]);
  const setRefs = (el) => {
    innerRef.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) ref.current = el;
  };
  return (
    <div className={className}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "mb-1 block text-[14px] font-semibold"}>
        {label}
      </label>
      <textarea
        ref={setRefs}
        id={id}
        value={value}
        style={{ minHeight }}
        className={`${inputBase} resize-none ${error ? "border-danger" : "border-border"}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || helper ? helpId : undefined}
        {...rest}
      />
      <Help id={helpId} error={error} helper={helper} counter={counter} />
    </div>
  );
});

/**
 * Native select with the same label/help wiring.
 * @param {{label:string, options:Array<{value:string,label:string}>, error?:string, helper?:string, hideLabel?:boolean}} props
 */
export const SelectField = forwardRef(function SelectField(
  { label, options, error, helper, hideLabel = false, id: idProp, className = "", ...rest },
  ref
) {
  const autoId = useId();
  const id = idProp || autoId;
  const helpId = `${id}-help`;
  return (
    <div className={className}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "mb-1 block text-[14px] font-semibold"}>
        {label}
      </label>
      <select
        ref={ref}
        id={id}
        className={`${inputBase} ${error ? "border-danger" : "border-border"}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || helper ? helpId : undefined}
        {...rest}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <Help id={helpId} error={error} helper={helper} />
    </div>
  );
});

/**
 * A 44px-tall switch row (role="switch").
 * @param {{label:string, checked:boolean, onChange:(v:boolean) => void, helper?:string, disabled?:boolean}} props
 */
export function Toggle({ label, checked, onChange, helper, disabled = false, className = "" }) {
  const id = useId();
  return (
    <div className={`flex items-start justify-between gap-4 ${className}`}>
      <div className="min-w-0">
        <label htmlFor={id} className="block min-h-[24px] font-semibold">
          {label}
        </label>
        {helper ? (
          <p id={`${id}-help`} className="text-[14px] text-muted">
            {helper}
          </p>
        ) : null}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={helper ? `${id}-help` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="relative inline-flex h-11 w-14 flex-none items-center justify-center disabled:opacity-50"
      >
        <span className={`absolute h-7 w-12 rounded-full transition-colors ${checked ? "bg-accent" : "bg-border"}`} aria-hidden="true" />
        <span
          className={`absolute h-5 w-5 rounded-full bg-surface shadow-1 transition-transform ${checked ? "translate-x-[10px]" : "-translate-x-[10px]"}`}
          aria-hidden="true"
        />
      </button>
    </div>
  );
}
