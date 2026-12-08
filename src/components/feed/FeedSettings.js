"use client";
/**
 * /stories/questions/settings (DQ-1): kinds mix, behavioral themes and technical topics (Story Bank tags),
 * tech stack chips (pre-filled from the profile), level, industries (≤ 5), target roles (≤ 5), questions per
 * day (1–5), a standing guidance note (≤ 300) and pause. Validated with the same rules as the API.
 */
import { useEffect, useState } from "react";
import { api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import { QUESTION_KINDS, QUESTION_KIND_LABEL, tagsForKind } from "#lib/catalog/stories.js";
import { FEED_LEVELS, FEED_LEVEL_LABEL, FEED_LIMITS, INDUSTRIES, INDUSTRY_LABEL } from "#lib/catalog/feed.js";
import { validatePreferences } from "#lib/feed/validate.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { SelectField, TextArea, Toggle } from "@/components/ui/Field.js";
import { ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import { ToggleChip } from "@/components/stories/StoryChips.js";
import { ChoiceChips, FeedChipInput } from "./FeedInputs.js";

function ChipGroup({ legend, help, error, children }) {
  return (
    <fieldset>
      <legend className="mb-1 block text-[15px] font-semibold">{legend}</legend>
      {help || error ? <p className={`mb-2 text-[14px] ${error ? "text-danger" : "text-muted"}`}>{error || help}</p> : null}
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}

const toggleIn = (xs, x) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

/** The feed settings page. */
export default function FeedSettings() {
  const { toast } = useToast();
  const { status, data, error, refresh } = useApi("/api/feed/preferences");
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [invalid, setInvalid] = useState(null);

  useEffect(() => {
    if (data?.preferences && !form) queueMicrotask(() => setForm({ ...data.preferences, guidance: data.preferences.guidance ?? "" }));
  }, [data, form]);

  if (status === "error" && !data) return <ErrorState title="We couldn't load your settings" error={error} onRetry={refresh} />;
  if (!form) return <Skeleton variant="card" count={3} label="Loading settings" />;

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const fieldError = (k) => (invalid?.field === k ? invalid.message : undefined);

  async function save() {
    const v = validatePreferences(form);
    if (!v.ok) return setInvalid(v);
    setInvalid(null);
    setBusy(true);
    setSaveError(null);
    try {
      const r = await api("/api/feed/preferences", { method: "PUT", body: v.data });
      setForm({ ...r.preferences, guidance: r.preferences.guidance ?? "" });
      toast({ message: "Settings saved. New questions follow them from your next batch.", tone: "success" });
    } catch (err) {
      setSaveError(err);
      if (err.field) setInvalid({ field: err.field, message: err.message });
    } finally {
      setBusy(false);
    }
  }

  const kindValue = form.kinds.length === 2 ? "BOTH" : form.kinds[0];
  const guidanceOver = form.guidance.length > FEED_LIMITS.guidanceMax;

  return (
    <div className="mx-auto w-full max-w-[760px]">
      <PageHeader
        title="Daily questions settings"
        subtitle={data.saved ? "These steer the questions we write for you." : "We filled these in from your profile. Check them and save to get questions written for you."}
        actions={
          <Button variant="secondary" href="/stories/questions">
            Back to questions
          </Button>
        }
      />
      <div className="flex flex-col gap-6">
        <div>
          <ChoiceChips
            legend="Kinds of questions"
            value={kindValue}
            onChange={(v) => set("kinds", v === "BOTH" ? [...QUESTION_KINDS] : [v])}
            options={[
              { value: "BEHAVIORAL", label: QUESTION_KIND_LABEL.BEHAVIORAL },
              { value: "TECHNICAL", label: QUESTION_KIND_LABEL.TECHNICAL },
              { value: "BOTH", label: "Both" },
            ]}
          />
        </div>

        {QUESTION_KINDS.map((kind) => (
          <ChipGroup
            key={kind}
            legend={kind === "BEHAVIORAL" ? "Behavioral themes" : "Technical topics"}
            help={kind === "BEHAVIORAL" ? "Pick themes you want to practise. Leave empty for a mix." : "Pick topics for technical questions. Leave empty for a mix."}
            error={fieldError("themes")}
          >
            {tagsForKind(kind).map((t) => (
              <ToggleChip key={t.key} pressed={form.themes.includes(t.key)} title={t.hint} onClick={() => set("themes", toggleIn(form.themes, t.key))}>
                {t.label}
              </ToggleChip>
            ))}
          </ChipGroup>
        ))}

        <FeedChipInput
          label="Tech stack"
          values={form.techStack}
          onChange={(v) => set("techStack", v)}
          max={FEED_LIMITS.maxTechStack}
          maxLength={FEED_LIMITS.techItemMax}
          placeholder="Add a technology, then press Enter"
          helper={`Up to ${FEED_LIMITS.maxTechStack}. Letters, numbers and . + # / - only.`}
          error={fieldError("techStack")}
        />

        <SelectField
          label="Level"
          value={form.level ?? ""}
          onChange={(e) => set("level", e.target.value || null)}
          options={[{ value: "", label: "Not set" }, ...FEED_LEVELS.map((l) => ({ value: l, label: FEED_LEVEL_LABEL[l] }))]}
          error={fieldError("level")}
        />

        <ChipGroup legend="Industries" help={`Up to ${FEED_LIMITS.maxIndustries}.`} error={fieldError("industries")}>
          {INDUSTRIES.map((k) => (
            <ToggleChip
              key={k}
              pressed={form.industries.includes(k)}
              disabled={!form.industries.includes(k) && form.industries.length >= FEED_LIMITS.maxIndustries}
              onClick={() => set("industries", toggleIn(form.industries, k))}
            >
              {INDUSTRY_LABEL[k]}
            </ToggleChip>
          ))}
        </ChipGroup>

        <FeedChipInput
          label="Target roles"
          values={form.roles}
          onChange={(v) => set("roles", v)}
          max={FEED_LIMITS.maxRoles}
          maxLength={FEED_LIMITS.roleMax}
          placeholder="e.g. Staff backend engineer"
          helper={`Up to ${FEED_LIMITS.maxRoles}.`}
          error={fieldError("roles")}
        />

        <div>
          <ChoiceChips
            legend="Questions per day"
            value={form.perDay}
            onChange={(v) => set("perDay", v)}
            options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }))}
          />
        </div>

        <TextArea
          label="A note for the question writer (optional)"
          helper="For example: more system design, fewer leadership questions. It steers the AI; it can't change these settings."
          value={form.guidance}
          onChange={(e) => set("guidance", e.target.value)}
          minHeight={72}
          error={fieldError("guidance") ?? (guidanceOver ? `Keep your note under ${FEED_LIMITS.guidanceMax} characters.` : undefined)}
          counter={{ text: `${form.guidance.length} / ${FEED_LIMITS.guidanceMax}`, over: guidanceOver }}
        />

        <Toggle label="Pause daily questions" helper="While paused, we don't prepare new questions. You can still open library questions." checked={form.paused} onChange={(v) => set("paused", v)} />

        {invalid && !["themes", "techStack", "level", "industries", "roles", "guidance"].includes(invalid.field) ? <p className="text-[14px] text-danger">{invalid.message}</p> : null}
        {saveError ? <ErrorAlert error={saveError} context="settings" onRetry={save} onDismiss={() => setSaveError(null)} /> : null}
        <div className="flex flex-wrap gap-2 pb-8">
          <Button onClick={save} loading={busy} loadingLabel="Saving…" disabled={guidanceOver}>
            Save settings
          </Button>
          <Button variant="secondary" href="/stories/questions">
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}
