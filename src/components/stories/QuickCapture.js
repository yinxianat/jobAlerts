"use client";
/**
 * Quick capture card (SB-1, SB-6): only the text is needed; the title is derived from the first
 * words. "Need an idea?" shows one random prompt with [Use this] and [Another]; using a prompt
 * shows it above the textarea and sets its tag. A failed save keeps the text and shows the
 * error with a way out. The session-expired case doesn't auto-redirect, so typed text isn't lost.
 * v2 (SB2-1, SB2-5): voice input, and after a save, "Make it a story with AI" for users with AI budget.
 */
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { randomPrompt, storyTagLabel } from "#lib/catalog/stories.js";
import { STORY_LIMITS, validateStoryCreate } from "#lib/stories/validate.js";
import Button, { IconButton } from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextArea } from "@/components/ui/Field.js";
import { Badge } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import { useUser } from "@/components/app/UserContext.js";
import VoiceInput from "./VoiceInput.js";

const COUNTER_FROM = STORY_LIMITS.text - 500;

/**
 * @param {{prompt:object|null, onPromptChange:(p:object|null) => void, onSaved:(story:object) => void}} props
 *   The ref exposes `focus()` so the empty state's prompt buttons can start a capture.
 */
const QuickCapture = forwardRef(function QuickCapture({ prompt, onPromptChange, onSaved }, ref) {
  const router = useRouter();
  const { toast } = useToast();
  const { aiUsage } = useUser();
  const canPolish = Number(aiUsage?.budgetCents) > 0;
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
    const body = { originalText: text, ...(prompt ? { promptKey: prompt.key, tags: [prompt.tag], questionKinds: [prompt.kind] } : {}) };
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
      toast({
        message: "Saved ✓",
        tone: "success",
        duration: canPolish ? 8000 : 5000,
        action: id ? (canPolish ? { label: "Make it a story with AI", onClick: () => open("?polish=1") } : { label: "Shape it", onClick: () => open("") }) : undefined,
      });
      onSaved(res?.story);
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
              <div className="mt-1">
                <Badge tone="neutral">{storyTagLabel(prompt.tag)}</Badge>
              </div>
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
