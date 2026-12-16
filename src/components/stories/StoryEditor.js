"use client";
/**
 * /stories/[id], the story editor (SB-6): title, month, where and role, the user's own words,
 * a collapsible STAR section, impact, skills, tags, question kinds and "Ready for interviews".
 * Explicit [Save] with an unsaved-changes guard and a "Saved ✓" toast; [Delete] asks first.
 * Fields are checked with the API's own rules before sending (src/lib/stories/form.js).
 * Story text is shown only in form controls (React text, never HTML; SB-5).
 * v2 (SB2-1, SB2-5): voice input on "Your story" and the AI story coach (StoryCoach).
 * Simple view (owner request 2026-12-16, the default): title, your words, the AI coach's rephrase (SimpleCoach) and
 * the final version. "Full (STAR)" shows everything. The choice is remembered per device; `?polish=1` opens Full,
 * `?rephrase=1` opens Simple with the coach rephrasing.
 */
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "#lib/client/api.js";
import { useApi, useStoredState } from "#lib/client/hooks.js";
import { STORY_VIEW_STORAGE } from "#lib/stories/rephrase-shared.js";
import { isStoryTag, storyTagLabel } from "#lib/catalog/stories.js";
import { STAR_FIELDS, STORY_LIMITS } from "#lib/stories/validate.js";
import { isDirty, toForm, toPatch, validateForm, yearOptions } from "#lib/stories/form.js";
import Alert from "@/components/ui/Alert.js";
import Button from "@/components/ui/Button.js";
import ChipInput from "@/components/ui/ChipInput.js";
import Dialog from "@/components/ui/Dialog.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { SelectField, TextArea, TextField, Toggle } from "@/components/ui/Field.js";
import Icon from "@/components/ui/icons.js";
import { ErrorState, FullPageError, Skeleton } from "@/components/ui/Misc.js";
import { Segmented } from "@/components/ui/Tabs.js";
import { useToast } from "@/components/ui/Toast.js";
import SimpleCoach from "./SimpleCoach.js";
import { KindToggles, StoryStatusBadge, TagPicker } from "./StoryChips.js";
import StoryCoach from "./StoryCoach.js";
import VoiceInput from "./VoiceInput.js";
import { useUnsavedGuard } from "./useUnsavedGuard.js";

const STAR_COPY = {
  situation: { label: "Situation", helper: "What was going on?" },
  task: { label: "Task", helper: "What did you need to do?" },
  action: { label: "Action", helper: <>What did <em>you</em> do? Use {"'I'"}, not {"'we'"}.</> },
  result: { label: "Result", helper: "What happened because of it? Numbers help." },
};
const MONTH_OPTS = [{ value: "", label: "Month" }, ...["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map((m, i) => ({ value: String(i + 1).padStart(2, "0"), label: m }))];
const FIELD_ORDER = ["title", "happenedOn", "workplace", "roleAtTime", "originalText", "finalText", ...STAR_FIELDS, "impact", "skills", "tags", "questionKinds"];
const NOT_FOUND_TITLE = "This story doesn't exist or was deleted.";

const counter = (value, max) => (value.length > max * 0.8 ? { text: `${value.length.toLocaleString("en-US")} / ${max.toLocaleString("en-US")}`, over: value.length > max } : undefined);

function NotFound() {
  return <FullPageError title={NOT_FOUND_TITLE} primary={{ label: "Back to stories", href: "/stories" }} />;
}

const VIEW_OPTIONS = [{ value: "simple", label: "Simple" }, { value: "full", label: "Full (STAR)" }];

/**
 * @param {{id:string, autoPolish?:boolean, autoRephrase?:boolean, card?:string|null}} props from quick capture:
 *   `autoPolish` starts a STAR draft (Full view), `autoRephrase` starts the simple coach (Simple view). `card` (from
 *   the Skill Mall) is the card the coach checks the story against; otherwise the story's first tag.
 */
export default function StoryEditor({ id, autoPolish = false, autoRephrase = false, card = null }) {
  const path = `/api/stories/${encodeURIComponent(id)}`;
  const { status, data, error, refresh } = useApi(path);
  const { toast } = useToast();
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [gone, setGone] = useState(false);
  const [starOpen, setStarOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [savedStatus, setSavedStatus] = useState(null);
  const [storyMeta, setStoryMeta] = useState(null);
  const starId = useId();
  const [storedView, setStoredView] = useStoredState(STORY_VIEW_STORAGE, "simple");
  const [forcedView, setForcedView] = useState(autoPolish ? "full" : autoRephrase ? "simple" : null);
  const full = (forcedView ?? storedView) === "full";
  const chooseView = (v) => {
    setForcedView(null);
    setStoredView(v);
  };
  const [coachPending, setCoachPending] = useState(false);
  const onCoachPending = useCallback((p) => setCoachPending(p), []);
  const [coachOpen, setCoachOpen] = useState(false);
  const onCoachOpen = useCallback((o) => setCoachOpen(o), []);
  const dirty = isDirty(form, saved);
  const { dialog, leave, release } = useUnsavedGuard(dirty || coachPending);
  const years = useMemo(() => [{ value: "", label: "Year" }, ...yearOptions().map((y) => ({ value: y, label: y }))], []);

  useEffect(() => {
    if (!data?.story || form) return;
    const f = toForm(data.story);
    queueMicrotask(() => {
      setForm(f);
      setSaved(f);
      setSavedStatus(data.story.status);
      setStoryMeta(data.story);
      setStarOpen(STAR_FIELDS.some((k) => f[k]));
    });
  }, [data, form]);

  const set = (k) => (v) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k] || (k.startsWith("happened") && errors.happenedOn)) setErrors((e) => ({ ...e, [k.startsWith("happened") ? "happenedOn" : k]: undefined }));
  };
  const onText = (k) => (e) => set(k)(e.target.value);

  function focusField(field) {
    if (STAR_FIELDS.includes(field)) setStarOpen(true);
    queueMicrotask(() => document.querySelector(`[data-field="${field}"] input, [data-field="${field}"] textarea, [data-field="${field}"] select, [data-field="${field}"] button`)?.focus());
  }

  /**
   * Save the form. `override` (the simple coach's title and final version) is merged in first.
   * @returns {Promise<boolean>} true when saved
   */
  async function save(e, override) {
    e?.preventDefault?.();
    if (saving || !form) return false;
    const next = override ? { ...form, ...override } : form;
    if (override) setForm(next);
    const found = validateForm(next);
    if (Object.keys(found).length) {
      setErrors(found);
      focusField(FIELD_ORDER.find((f) => found[f]) || Object.keys(found)[0]);
      return false;
    }
    setSaving(true);
    setSaveError(null);
    setErrors({});
    try {
      const res = await api(path, { method: "PATCH", body: toPatch(next), redirectOn401: false });
      const f = toForm(res.story);
      setForm(f);
      setSaved(f);
      setSavedStatus(res.story.status);
      setStoryMeta(res.story);
      toast({ message: "Saved ✓", tone: "success" });
      return true;
    } catch (err) {
      if (err.code === "not_found") {
        release();
        setGone(true);
      }
      else if (err.field && FIELD_ORDER.includes(err.field)) {
        setErrors({ [err.field]: err.message || "Check this field." });
        focusField(err.field);
      } else setSaveError(err);
      return false;
    } finally {
      setSaving(false);
    }
  }

  // After an AI draft is saved or undone: the editor shows the story the server now has.
  function replaceStory(story) {
    const f = toForm(story);
    setForm(f);
    setSaved(f);
    setSavedStatus(story.status);
    setStoryMeta(story);
    setErrors({});
    if (STAR_FIELDS.some((k) => f[k])) setStarOpen(true);
  }

  // Skill Mall: put the story under another card (add its tag), or move it there (replace the checked card's tag).
  async function useCard(key, mode) {
    const current = coachCard;
    const base = mode === "move" ? form.tags.filter((t) => t !== current) : form.tags;
    const tags = [key, ...base.filter((t) => t !== key)].slice(0, STORY_LIMITS.tags);
    const ok = await save(null, { tags });
    if (ok) toast({ message: mode === "move" ? `Moved to ${storyTagLabel(key)}.` : `Added to ${storyTagLabel(key)}.`, tone: "success" });
    return ok;
  }

  async function doDelete() {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api(path, { method: "DELETE" });
    } catch (err) {
      if (err.code !== "not_found") {
        setDeleteError(err);
        setDeleting(false);
        return;
      }
    }
    release();
    setConfirmDelete(false);
    toast({ message: "Story deleted." });
    leave("/stories");
  }

  const coachCard = isStoryTag(card) ? card : (saved?.tags ?? []).find(isStoryTag) ?? null;

  if (status === "error" && !data) {
    if (error?.code === "not_found") return <NotFound />;
    return (
      <div className="max-w-[720px]">
        <BackLink />
        <ErrorState title="We couldn't load this story." error={error} onRetry={refresh} />
      </div>
    );
  }
  if (!form) {
    return (
      <div className="max-w-[720px]" aria-busy="true">
        <BackLink />
        <Skeleton lines={10} height={22} label="Loading your story" />
      </div>
    );
  }

  return (
    <form onSubmit={save} noValidate className="max-w-[720px]">
      <BackLink />
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <h1 className="min-w-0 flex-1 text-[28px] font-semibold leading-tight break-anywhere">{saved.title || "Untitled story"}</h1>
        <StoryStatusBadge status={savedStatus} />
      </div>
      <div className="-mt-2 mb-5 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="story-view">
        <Segmented ariaLabel="How much to show" options={VIEW_OPTIONS} value={full ? "full" : "simple"} onChange={chooseView} />
        <p className="text-[14px] text-muted">{full ? "Every detail: STAR, skills, tags and the story coach." : "Just your words, a title and a final version."}</p>
      </div>

      {gone ? (
        <Alert tone="danger" className="mb-4" action={{ label: "Back to stories", href: "/stories" }}>
          {NOT_FOUND_TITLE} Copy anything you want to keep before you leave.
        </Alert>
      ) : null}

      <div className="space-y-5">
        <div data-field="title">
          <TextField
            label="Title"
            value={form.title}
            onChange={onText("title")}
            maxLength={STORY_LIMITS.title}
            error={errors.title}
            helper="Leave it empty to use the first words of your story."
          />
        </div>

        {full ? (
        <>
        <fieldset data-field="happenedOn">
          <legend className="mb-1 block text-[14px] font-semibold">When did it happen?</legend>
          <div className="grid grid-cols-2 gap-3 sm:max-w-[360px]">
            <SelectField label="Month" hideLabel options={MONTH_OPTS} value={form.happenedMonth} onChange={(e) => set("happenedMonth")(e.target.value)} />
            <SelectField label="Year" hideLabel options={years} value={form.happenedYear} onChange={(e) => set("happenedYear")(e.target.value)} />
          </div>
          <p className={`mt-1 text-[14px] ${errors.happenedOn ? "text-danger" : "text-muted"}`}>{errors.happenedOn || "Optional. The month is enough."}</p>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <div data-field="workplace">
            <TextField label="Where were you working?" value={form.workplace} onChange={onText("workplace")} maxLength={STORY_LIMITS.workplace} error={errors.workplace} placeholder="Company or team" />
          </div>
          <div data-field="roleAtTime">
            <TextField label="Your role then" value={form.roleAtTime} onChange={onText("roleAtTime")} maxLength={STORY_LIMITS.roleAtTime} error={errors.roleAtTime} placeholder="e.g. Senior engineer" />
          </div>
        </div>
        </>
        ) : null}

        <div data-field="originalText">
          {form.questionText ? (
            <div className="mb-3 rounded-sm border border-border bg-surface-2 p-3" data-testid="story-question">
              <p className="text-[13px] font-semibold uppercase tracking-wide text-muted">Question</p>
              <p className="pre-line mt-1 font-semibold break-anywhere">{form.questionText}</p>
            </div>
          ) : null}
          <TextArea
            label={form.questionText ? "Your answer" : "Your story (your own words)"}
            value={form.originalText}
            onChange={onText("originalText")}
            maxLength={STORY_LIMITS.text}
            minHeight={180}
            maxHeightVh={70}
            error={errors.originalText}
            helper={full ? "Rough English is fine. You can shape it below." : "Write or speak it any way you like: rough English, Mandarin, or both."}
            counter={counter(form.originalText, STORY_LIMITS.text)}
          />
          <div className="mt-2">
            <VoiceInput
              label={form.questionText ? "Speak your answer" : "Speak your story"}
              showPrivacy
              onAppend={(t) => set("originalText")(form.originalText.trim() ? `${form.originalText.trimEnd()}\n${t}` : t)}
              onTypeInstead={() => document.querySelector('[data-field="originalText"] textarea')?.focus()}
            />
          </div>
        </div>

        {!full && storyMeta && !gone ? (
          <SimpleCoach
            storyId={id}
            text={form.originalText}
            autoStart={autoRephrase}
            hasFinal={Boolean(saved.finalText)}
            onPending={onCoachPending}
            onOpenChange={onCoachOpen}
            onSave={(fields) => save(null, fields)}
            card={coachCard}
            tags={form.tags}
            onUseCard={useCard}
          />
        ) : null}

        {!full && saved.tags.length ? (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px]" data-testid="story-cards">
            <span className="text-muted">Skill Mall cards:</span>
            {saved.tags.map((t) => (
              <Link key={t} href={`/mall/${encodeURIComponent(t)}`} className="font-semibold">
                {storyTagLabel(t)}
              </Link>
            ))}
          </p>
        ) : null}

        {/* While the coach's draft is open and there's no final version yet, one draft box is enough. */}
        <div data-field="finalText" hidden={!full && coachOpen && !form.finalText.trim()}>
          <TextArea
            label="Final version"
            value={form.finalText}
            onChange={onText("finalText")}
            maxLength={STORY_LIMITS.text}
            minHeight={full ? 120 : 160}
            maxHeightVh={60}
            error={errors.finalText}
            helper={errors.finalText ? undefined : "The version you'd tell in an interview. The AI coach can write it for you, and you can edit it."}
            counter={counter(form.finalText, STORY_LIMITS.text)}
          />
        </div>

        {storyMeta && !gone ? (
          <section className="rounded-md border border-border bg-surface p-4" data-testid="english-practice-entry">
            <h2 className="text-[17px] font-semibold">Practice saying it in English</h2>
            <p className="mt-1 text-[15px] text-muted">Tell it in your own language or rough English. Get a simple English version with key phrases, then practice saying it step by step.</p>
            <Link
              href={`/stories/${encodeURIComponent(id)}/practice`}
              className="mt-3 inline-flex min-h-[44px] items-center rounded-md border border-border bg-surface px-4 font-semibold no-underline hover:bg-surface-2"
            >
              Practice in English
            </Link>
          </section>
        ) : null}

        {full ? (
        <>
        {storyMeta && !gone ? <StoryCoach storyId={id} story={storyMeta} dirty={dirty} onStoryReplaced={replaceStory} autoStart={autoPolish} /> : null}

        <section className="rounded-md border border-border bg-surface">
          <h2>
            <button
              type="button"
              aria-expanded={starOpen}
              aria-controls={starId}
              onClick={() => setStarOpen((o) => !o)}
              className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 text-left text-[17px] font-semibold"
            >
              <span>Shape it for interviews (STAR)</span>
              <span className={`transition-transform ${starOpen ? "rotate-180" : ""}`}>
                <Icon name="chevronDown" size={20} />
              </span>
            </button>
          </h2>
          <div id={starId} hidden={!starOpen} className="space-y-4 border-t border-border p-4">
            {STAR_FIELDS.map((k) => (
              <div key={k} data-field={k}>
                <TextArea
                  label={STAR_COPY[k].label}
                  helper={errors[k] ? undefined : STAR_COPY[k].helper}
                  error={errors[k]}
                  value={form[k]}
                  onChange={onText(k)}
                  maxLength={STORY_LIMITS.star}
                  minHeight={88}
                  counter={counter(form[k], STORY_LIMITS.star)}
                />
              </div>
            ))}
          </div>
        </section>

        <div data-field="impact">
          <TextField
            label="Impact (optional)"
            value={form.impact}
            onChange={onText("impact")}
            maxLength={STORY_LIMITS.impact}
            error={errors.impact}
            placeholder="e.g. Cut page load from 4 s to 1 s"
            counter={counter(form.impact, STORY_LIMITS.impact)}
          />
        </div>

        <div data-field="skills">
          <ChipInput
            label="Skills and technologies"
            values={form.skills}
            onChange={set("skills")}
            max={STORY_LIMITS.skills}
            maxLength={STORY_LIMITS.skillChars}
            error={errors.skills}
            helper={`Press Enter after each one. Up to ${STORY_LIMITS.skills}.`}
            placeholder="e.g. Kafka"
          />
        </div>

        <div data-field="tags">
          <TagPicker value={form.tags} onChange={set("tags")} error={errors.tags} />
        </div>

        <div data-field="questionKinds">
          <KindToggles value={form.questionKinds} onChange={set("questionKinds")} error={errors.questionKinds} />
        </div>

        <Toggle
          label="Ready for interviews"
          helper="Turn this on when you could tell this story in an interview."
          checked={form.ready}
          onChange={set("ready")}
        />
        </>
        ) : null}

      </div>

      {saveError ? <ErrorAlert error={saveError} context="save" onRetry={save} onDismiss={() => setSaveError(null)} className="mt-5" /> : null}

      <div className="sticky bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+8px)] z-10 mt-6 flex flex-wrap items-center gap-3 rounded-md border border-border bg-bg/95 p-2 shadow-1 backdrop-blur lg:bottom-4">
        <Button type="submit" loading={saving} loadingLabel="Saving…" disabled={!dirty || gone} className="min-w-[120px]">
          Save
        </Button>
        <p role="status" className="min-w-0 flex-1 text-[14px] text-muted">
          {dirty ? "You have unsaved changes." : "All changes saved."}
        </p>
        <Button variant="danger-text" icon="trash" onClick={() => { setDeleteError(null); setConfirmDelete(true); }} disabled={gone}>
          Delete
        </Button>
      </div>

      <Dialog
        open={confirmDelete}
        onClose={() => !deleting && setConfirmDelete(false)}
        title="Delete this story? This can't be undone."
        description="Its English practice is deleted too. Phrases you saved from it stay in My phrases."
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="danger" onClick={doDelete} loading={deleting} loadingLabel="Deleting…">
              Delete
            </Button>
          </>
        }
      >
        {deleteError ? <ErrorAlert error={deleteError} context="save" onRetry={doDelete} compact /> : null}
      </Dialog>
      {dialog}
    </form>
  );
}

function BackLink() {
  return (
    <Link href="/stories" className="mb-3 inline-flex min-h-[44px] items-center gap-1 font-semibold no-underline">
      <Icon name="chevronLeft" size={20} />
      Stories
    </Link>
  );
}
