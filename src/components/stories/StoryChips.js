"use client";
/**
 * Small Story Bank pieces: a toggle chip (44 px tall, aria-pressed), the tag picker grouped
 * Behavioral / Technical, the question-kind toggles, the status badge and a pin icon
 * (the shared icon set has no pin).
 */
import { QUESTION_KINDS, QUESTION_KIND_LABEL, STORY_TAG_BY_KEY, storyTagLabel, tagsForKind } from "#lib/catalog/stories.js";
import { STORY_LIMITS } from "#lib/stories/validate.js";
import { Badge } from "@/components/ui/Misc.js";

/**
 * A pressable chip used for filters and pickers.
 * @param {{pressed:boolean, onClick:() => void, children:any, disabled?:boolean, title?:string, count?:number}} props
 */
export function ToggleChip({ pressed, onClick, children, disabled = false, title, count }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-sm border px-3 text-[14px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        pressed ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-text hover:bg-surface-2"
      }`}
    >
      {pressed ? <span aria-hidden="true">✓</span> : null}
      <span>{children}</span>
      {Number.isFinite(count) ? <span className="tabular text-muted">{count}</span> : null}
    </button>
  );
}

/**
 * Tag picker for the editor (catalog tags only, up to STORY_LIMITS.tags).
 * @param {{value:string[], onChange:(tags:string[]) => void, error?:string}} props
 */
export function TagPicker({ value, onChange, error }) {
  const full = value.length >= STORY_LIMITS.tags;
  const toggle = (key) => onChange(value.includes(key) ? value.filter((k) => k !== key) : full ? value : [...value, key]);
  return (
    <fieldset>
      <legend className="mb-1 block text-[14px] font-semibold">Tags</legend>
      <p id="story-tags-help" className={`mb-2 text-[14px] ${error ? "text-danger" : "text-muted"}`}>
        {error || (full ? `You've chosen ${STORY_LIMITS.tags} tags, the most allowed. Remove one to add another.` : "What kind of interview question does this story answer?")}
      </p>
      {QUESTION_KINDS.map((kind) => (
        <div key={kind} className="mb-3">
          <p className="mb-1.5 text-[13px] font-semibold uppercase tracking-wide text-muted">{QUESTION_KIND_LABEL[kind]}</p>
          <div className="flex flex-wrap gap-2">
            {tagsForKind(kind).map((t) => (
              <ToggleChip key={t.key} pressed={value.includes(t.key)} disabled={full && !value.includes(t.key)} title={t.hint} onClick={() => toggle(t.key)}>
                {t.label}
              </ToggleChip>
            ))}
          </div>
        </div>
      ))}
    </fieldset>
  );
}

/**
 * Behavioral / Technical toggles; at least one stays on.
 * @param {{value:string[], onChange:(kinds:string[]) => void, error?:string}} props
 */
export function KindToggles({ value, onChange, error }) {
  const toggle = (k) => {
    if (value.includes(k)) {
      if (value.length > 1) onChange(value.filter((x) => x !== k));
    } else onChange(QUESTION_KINDS.filter((x) => x === k || value.includes(x)));
  };
  return (
    <fieldset>
      <legend className="mb-1 block text-[14px] font-semibold">Question kind</legend>
      <p className={`mb-2 text-[14px] ${error ? "text-danger" : "text-muted"}`}>{error || "Choose one or both. At least one stays on."}</p>
      <div className="flex flex-wrap gap-2">
        {QUESTION_KINDS.map((k) => (
          <ToggleChip key={k} pressed={value.includes(k)} onClick={() => toggle(k)}>
            {QUESTION_KIND_LABEL[k]}
          </ToggleChip>
        ))}
      </div>
    </fieldset>
  );
}

/** @param {{status:string}} props "Draft" or "Ready" (text, never colour only) */
export function StoryStatusBadge({ status }) {
  return status === "READY" ? <Badge tone="success">Ready</Badge> : <Badge tone="muted">Draft</Badge>;
}

/** @param {{tags:string[]}} props read-only tag chips */
export function TagBadges({ tags }) {
  return tags.map((t) => (
    <Badge key={t} tone="neutral" title={STORY_TAG_BY_KEY[t]?.hint}>
      {storyTagLabel(t)}
    </Badge>
  ));
}

/** @param {{filled?:boolean, size?:number}} props a pushpin icon */
export function PinIcon({ filled = false, size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
    </svg>
  );
}
