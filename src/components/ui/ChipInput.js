"use client";
/**
 * Free-entry chip list with optional suggestion chips (profile titles,
 * skills, exclude keywords). Enter or comma adds; Backspace on an empty
 * field removes the last chip; each chip has a 44 px remove button.
 */
import { useId, useState } from "react";
import Icon from "./icons.js";

/**
 * @param {{label:string, values:string[], onChange:(v:string[]) => void, suggestions?:string[], helper?:string, placeholder?:string, max?:number, maxLength?:number, error?:string}} props
 */
export default function ChipInput({ label, values, onChange, suggestions = [], helper, placeholder, max = 50, maxLength = 80, error }) {
  const id = useId();
  const [draft, setDraft] = useState("");
  const lower = new Set(values.map((v) => v.toLowerCase()));
  const add = (raw) => {
    const v = String(raw || "").trim().slice(0, maxLength);
    if (!v || lower.has(v.toLowerCase()) || values.length >= max) return;
    onChange([...values, v]);
  };
  const remove = (v) => onChange(values.filter((x) => x !== v));
  const left = suggestions.filter((s) => !lower.has(s.toLowerCase()));
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[14px] font-semibold">
        {label}
      </label>
      <div className={`flex flex-wrap items-center gap-1 rounded-sm border bg-surface p-1 ${error ? "border-danger" : "border-border"}`}>
        {values.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-sm bg-accent-soft pl-2 text-[14px] font-semibold text-text">
            {v}
            <button type="button" aria-label={`Remove ${v}`} onClick={() => remove(v)} className="inline-flex h-11 w-11 items-center justify-center rounded-sm text-muted hover:text-text">
              <Icon name="x" size={14} />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          placeholder={values.length ? "" : placeholder}
          maxLength={maxLength}
          aria-describedby={helper || error ? `${id}-help` : undefined}
          onChange={(e) => {
            const v = e.target.value;
            if (v.includes(",")) {
              v.split(",").forEach(add);
              setDraft("");
            } else setDraft(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(draft);
              setDraft("");
            } else if (e.key === "Backspace" && !draft && values.length) {
              remove(values[values.length - 1]);
            }
          }}
          onBlur={() => {
            if (draft.trim()) {
              add(draft);
              setDraft("");
            }
          }}
          className="min-h-[44px] min-w-[140px] flex-1 bg-transparent px-2 text-[16px] focus:outline-none"
        />
      </div>
      {helper || error ? (
        <p id={`${id}-help`} className={`mt-1 text-[14px] ${error ? "text-danger" : "text-muted"}`}>
          {error || helper}
        </p>
      ) : null}
      {left.length ? (
        <div className="mt-2 flex flex-wrap gap-2" aria-label={`Suggested ${label.toLowerCase()}`}>
          {left.map((s) => (
            <button key={s} type="button" onClick={() => add(s)} className="inline-flex min-h-[44px] items-center gap-1 rounded-sm border border-border px-3 text-[14px] hover:bg-surface-2">
              <Icon name="plus" size={14} />
              {s}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Multi-select as toggle chips (aria-pressed).
 * @param {{label:string, options:Array<{value:string,label:string}>, values:string[], onChange:(v:string[]) => void, helper?:string}} props
 */
export function ToggleChips({ label, options, values, onChange, helper }) {
  const set = new Set(values);
  return (
    <fieldset>
      <legend className="mb-1 block text-[14px] font-semibold">{label}</legend>
      {helper ? <p className="mb-2 text-[14px] text-muted">{helper}</p> : null}
      <div className="flex flex-wrap gap-2">
        {options.map((o) => {
          const on = set.has(o.value);
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? values.filter((v) => v !== o.value) : [...values, o.value])}
              className={`inline-flex min-h-[44px] items-center gap-1 rounded-sm border px-3 text-[14px] font-semibold ${on ? "border-accent bg-accent-soft text-accent" : "border-border text-text hover:bg-surface-2"}`}
            >
              {on ? <Icon name="check" size={14} /> : null}
              {o.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
