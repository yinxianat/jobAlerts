"use client";
/**
 * Quick capture card (SB-1, SB-6): only the text is needed; the title is derived from the first
 * words. "Need an idea?" shows one random prompt with [Use this] and [Another]; using a prompt
 * shows it above the textarea and sets its tag. A failed save keeps the text and shows the
 * error with a way out. The session-expired case doesn't auto-redirect, so typed text isn't lost.
 * v2 (SB2-1, SB2-5): voice input. With AI budget, the "AI story coach" switch is on by default: saving opens
 * the story with the coach drafting. With the switch off, the toast still offers "Make it a story with AI".
 * Simple view (2026-12-16): in the Simple view (the default) the coach rephrases the story (`?rephrase=1`); in
 * the Full view it drafts STAR (`?polish=1`).
 */
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { useStoredState } from "#lib/client/hooks.js";
import { STORY_VIEW_STORAGE } from "#lib/stories/rephrase-shared.js";
import { randomPrompt, storyTagLabel } from "#lib/catalog/stories.js";
import { STORY_LIMITS, validateStoryCreate } from "#lib/stories/validate.js";
import Button, { IconButton } from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextArea, Toggle } from "@/components/ui/Field.js";
import { Badge } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import VoiceInput from "./VoiceInput.js";
import { useStoryCoachPref } from "./useStoryCoachPref.js";

const COUNTER_FROM = STORY_LIMITS.text - 500;

/**
 * @param {{prompt:object|null, onPromptChange:(p:object|null) => void, onSaved:(story:object) => void}} props
 *   The ref exposes `focus()` so the empty state's prompt buttons can start a capture.
 */
const QuickCapture = forwardRef(function QuickCapture({ prompt, onPromptChange, onSaved }, ref) {
  const router = useRouter();
  const { toast } = useToast();
  const coach = useStoryCoachPref();
  const canPolish = coach.available;
  const [storyView] = useStoredState(STORY_VIEW_STORAGE, "simple");
  const simple = storyView !== "full";
  const textRef = useRef(null);
  const [text, setText] = useState("");
  const [idea, setIdea] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [fieldError, setFieldError] = useState("");

  useImperativeHandle(ref, () => ({ focus: () => textRef.current?.focus() }), []);

  async function save(e) {
    e?.preventDefault();
    if (saving) return;
    const body = { originalText: text, ...(prompt?.key ? { promptKey: prompt.key, tags: [prompt.tag], questionKinds: [prompt.kind] } : {}) };
    const v = validateStoryCreate(body);
    if (!v.ok) {
      setFieldError(v.message);
      textRef.current?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    setFieldError("");
    try {
      const res = await api("/api/stories", { method: "POST", body, redirectOn401: false });
      setText("");
      setIdea(null);
      onPromptChange(null);
      const id = res?.story?.id;
      const open = (q) => router.push(`/stories/${encodeURIComponent(id)}${q}`);
      onSaved(res?.story);
      if (id && coach.auto) {
        toast({ message: simple ? "Saved ✓ The AI coach is rephrasing your story." : "Saved ✓ The AI story coach is drafting a STAR version.", tone: "success" });
        open(simple ? "?rephrase=1" : "?polish=1");
        return;
      }
      toast({
        message: "Saved ✓",
        tone: "success",
        duration: canPolish ? 8000 : 5000,
        action: id
          ? canPolish
            ? simple
              ? { label: "Rephrase with AI", onClick: () => open("?rephrase=1") }
              : { label: "Make it a story with AI", onClick: () => open("?polish=1") }
            : { label: "Shape it", onClick: () => open("") }
          : undefined,
      });
    } catch (err) {
      if (err.field === "originalText") setFieldError(err.message || "Check your story and try again.");
      else setError(err);
    } finally {
      setSaving(false);
    }
  }

  const applyPrompt = (p) => {
    onPromptChange(p);
    setIdea(null);
    textRef.current?.focus();
  };

  return (
    <section aria-labelledby="quick-capture-title" className="rounded-md border border-border bg-surface p-4 shadow-1">
      <h2 id="quick-capture-title" className="sr-only">
        Quick capture
      </h2>
      <form onSubmit={save} noValidate>
        {prompt ? (
          <div className="mb-3 flex items-start gap-2 rounded-sm bg-accent-soft p-3" data-testid="active-prompt">
            <div className="min-w-0 flex-1">
              <p className="font-semibold break-anywhere">{prompt.text}</p>
              {prompt.tag ? (
                <div className="mt-1">
                  <Badge tone="neutral">{storyTagLabel(prompt.tag)}</Badge>
                </div>
              ) : null}
            </div>
            <IconButton icon="x" label="Don't use this prompt" onClick={() => onPromptChange(null)} />
          </div>
        ) : null}
        <TextArea
          ref={textRef}
          label="What happened?"
          hideLabel
          placeholder="What happened? Rough notes are fine."
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (fieldError) setFieldError("");
          }}
          maxLength={STORY_LIMITS.text}
          minHeight={96}
          error={fieldError || undefined}
          counter={text.length > COUNTER_FROM ? { text: `${text.length.toLocaleString("en-US")} / ${STORY_LIMITS.text.toLocaleString("en-US")}`, over: text.length > STORY_LIMITS.text } : undefined}
        />
        <div className="mt-2">
          <VoiceInput
            label="Speak"
            showPrivacy
            onAppend={(t) => {
              setText((x) => (x.trim() ? `${x.trimEnd()}\n${t}` : t));
              setFieldError("");
            }}
            onTypeInstead={() => textRef.current?.focus()}
          />
        </div>
        {canPolish ? (
          <Toggle
            className="mt-3"
            label="AI story coach"
            helper={
              coach.on
                ? simple
                  ? "After you save, the coach suggests a title, better wordings and a final draft for you to review. Your words are kept."
                  : "After you save, the coach drafts a STAR version for you to review. Your words are kept."
                : "Off: your story is saved as you wrote it. You can still ask the coach later."
            }
            checked={coach.on}
            onChange={coach.setOn}
          />
        ) : null}
        {error ? <ErrorAlert error={error} context="save" onRetry={save} onDismiss={() => setError(null)} compact className="mt-3" /> : null}
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <Button type="submit" loading={saving} loadingLabel="Saving…" className="w-full sm:w-auto">
            Save
          </Button>
          {!idea ? (
            <Button variant="text" onClick={() => setIdea(randomPrompt({ exclude: prompt?.key }))}>
              Need an idea?
            </Button>
          ) : null}
        </div>
      </form>
      {idea ? (
        <div id="story-idea" className="mt-3 rounded-sm border border-border bg-surface-2 p-3" role="region" aria-label="Story idea" aria-live="polite">
          <p className="font-semibold break-anywhere">{idea.text}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => applyPrompt(idea)}>
              Use this
            </Button>
            <Button variant="text" onClick={() => setIdea(randomPrompt({ exclude: idea.key }))}>
              Another
            </Button>
            <Button variant="text" onClick={() => setIdea(null)}>
              Close
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
});

export default QuickCapture;
