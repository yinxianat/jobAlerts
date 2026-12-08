"use client";
/**
 * Small inputs for the feed settings with 44 px touch targets on phones (DQ-1): a single-choice chip group
 * (radio semantics) and a chip input whose remove buttons and text box are 44 px tall.
 */
import { useId, useState } from "react";
import { ToggleChip } from "@/components/stories/StoryChips.js";

/**
 * One choice from a few options, as chips.
 * @param {{legend:string, options:Array<{value:any, label:string}>, value:any, onChange:(v:any) => void}} props
 */
export function ChoiceChips({ legend, options, value, onChange }) {
  return (
    <fieldset>
      <legend className="mb-1 block text-[15px] font-semibold">{legend}</legend>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={legend}>
        {options.map((o) => (
          <ToggleChip key={String(o.value)} pressed={value === o.value} onClick={() => onChange(o.value)}>
            {o.label}
          </ToggleChip>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Free-text chips (tech stack, target roles). Enter or comma adds; each chip has a 44 px remove button.
 * @param {{label:string, values:string[], onChange:(v:string[]) => void, max:number, maxLength:number, placeholder?:string, helper?:string, error?:string}} props
 */
export function FeedChipInput({ label, values, onChange, max, maxLength, placeholder, helper, error }) {
  const id = useId();
  const [draft, setDraft] = useState("");
  const lower = new Set(values.map((v) => v.toLowerCase()));
  const full = values.length >= max;
  const add = (raw) => {
    const v = String(raw || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
    if (!v || lower.has(v.toLowerCase()) || full) return;
    onChange([...values, v]);
  };
  const remove = (v) => onChange(values.filter((x) => x !== v));
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[15px] font-semibold">
        {label}
      </label>
      <div className={`flex flex-wrap items-center gap-1.5 rounded-sm border bg-surface p-1 ${error ? "border-danger" : "border-border"}`}>
        {values.map((v) => (
          <span key={v} className="inline-flex min-h-[44px] items-center rounded-sm bg-accent-soft pl-3 text-[15px] font-semibold break-anywhere">
            {v}
            <button type="button" aria-label={`Remove ${v}`} onClick={() => remove(v)} className="inline-flex h-11 w-11 flex-none items-center justify-center rounded-sm text-muted hover:text-text">
              <span aria-hidden="true">×</span>
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          disabled={full}
          placeholder={full ? `${max} added, the most allowed` : values.length ? "Add another" : placeholder}
          maxLength={maxLength}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-help`}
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
            } else if (e.key === "Backspace" && !draft && values.length) remove(values[values.length - 1]);
          }}
          onBlur={() => {
            if (draft.trim()) {
              add(draft);
              setDraft("");
            }
          }}
          className="min-h-[44px] min-w-[140px] flex-1 bg-transparent px-2 text-[16px] focus:outline-none disabled:cursor-not-allowed"
        />
      </div>
      <p id={`${id}-help`} className={`mt-1 text-[14px] ${error ? "text-danger" : "text-muted"}`}>
        {error || helper}
      </p>
    </div>
  );
}
