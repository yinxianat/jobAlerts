"use client";
/**
 * The editor's AI story coach section (TEAM-BRIEF SB2-2, SB2-3, SB2-5): "Make it a story with AI"
 * (or "Polish again" when STAR fields exist), the synchronous polish request with its progress line,
 * the PolishPanel for an open session, Save (toast "Saved ✓. Your original words are kept." with
 * [Undo polish]), Discard, and Undo. Nothing is sent to the AI until the user presses a button.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "#lib/client/api.js";
import { useNow } from "#lib/client/hooks.js";
import Alert from "@/components/ui/Alert.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { useToast } from "@/components/ui/Toast.js";
import { useUser } from "@/components/app/UserContext.js";
import PolishPanel from "./PolishPanel.js";
import StoryQA from "./StoryQA.js";

const SLOW_AFTER_MS = 30_000;

/**
 * @param {{storyId:string, story:object, dirty:boolean, onStoryReplaced:(story:object) => void, autoStart?:boolean}} props
 *   `story` is the last saved API story (with polishSession and canUndoPolish)
 */
export default function StoryCoach({ storyId, story, dirty, onStoryReplaced, autoStart = false }) {
  const base = `/api/stories/${encodeURIComponent(storyId)}/polish`;
  const { toast } = useToast();
  const { aiUsage, user } = useUser();
  const now = useNow(1000);
  const [session, setSession] = useState(story.polishSession ?? null);
  const [busySince, setBusySince] = useState(null);
  const [error, setError] = useState(null);
  const [lastFeedback, setLastFeedback] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [undoing, setUndoing] = useState(false);
  const started = useRef(false);
  // No AI key on the server counts as "can't run" too, but gets its own message (2026-12-10).
  const notConfigured = aiUsage?.configured === false;
  const noBudget = Boolean(aiUsage && (Number(aiUsage.budgetCents) === 0 || notConfigured));
  const hasStar = ["situation", "task", "action", "result"].some((k) => story[k]);
  // DQ-3: a question saved without an answer can't be polished (the server refuses it too).
  const noAnswer = !String(story.originalText ?? "").trim();
  const busy = busySince !== null;

  const polish = useCallback(
    async (feedback) => {
      setBusySince(Date.now());
      setError(null);
      setLastFeedback(feedback ?? null);
      try {
        const res = await api(base, { method: "POST", body: feedback ? { feedback } : {}, timeoutMs: 75_000, redirectOn401: false });
        setSession(res.session);
      } catch (err) {
        setError(err);
      } finally {
        setBusySince(null);
      }
    },
    [base]
  );

  useEffect(() => {
    if (!autoStart || started.current || session || noBudget || dirty || noAnswer) return;
    started.current = true;
    // One-shot: a reload must not start another draft.
    window.history.replaceState(window.history.state, "", window.location.pathname);
    queueMicrotask(() => polish(null));
  }, [autoStart, session, noBudget, dirty, noAnswer, polish]);

  async function undo() {
    setUndoing(true);
    try {
      const res = await api(`${base}/undo`, { method: "POST", body: {} });
      onStoryReplaced(res.story);
      toast({ message: "Polish undone. Your earlier STAR fields are back." });
    } catch (err) {
      toast({ message: err.code === "offline" ? "You're offline. Changes won't save until you reconnect." : "Couldn't undo the polish. Reload and try again.", tone: "danger" });
    } finally {
      setUndoing(false);
    }
  }

  async function save(choice) {
    setSaving(true);
    setSaveError(null);
    try {
      const res = await api(`${base}/accept`, { method: "POST", body: choice, redirectOn401: false });
      setSession(null);
      onStoryReplaced(res.story);
      const extra = res.notRemoved?.length ? ` Edit out: ${res.notRemoved.map((c) => `'${c}'`).join(", ")}.` : "";
      toast({ message: `Saved ✓. Your original words are kept.${extra}`, tone: "success", duration: 8000, action: { label: "Undo polish", onClick: undo } });
    } catch (err) {
      setSaveError(err);
    } finally {
      setSaving(false);
    }
  }

  async function discard() {
    try {
      await api(base, { method: "DELETE" });
      setSession(null);
      setError(null);
      toast({ message: "Draft discarded." });
    } catch (err) {
      setSaveError(err);
    }
  }

  const progress = busy ? (
    <p className="mt-3 flex items-center gap-2 text-[15px]" role="status" data-testid="polish-progress">
      <span className="spinner text-accent" aria-hidden="true" />
      {now - busySince > SLOW_AFTER_MS ? "Taking longer than usual. Please keep this page open." : "Drafting your story… usually under 30 seconds."}
    </p>
  ) : null;

  const lastRound = session?.rounds?.at(-1);
  // Coach Q&A (2026-12-10): follow-up questions, answers and rephrasing, below the coach.
  const qa = noBudget ? null : (
    <StoryQA
      storyId={storyId}
      canAi={!noBudget}
      draftQuestions={lastRound?.draft?.questions ?? []}
      draftAt={lastRound?.createdAt ?? story.aiPolishedAt ?? null}
      busy={busy}
      dirty={dirty}
      noAnswer={noAnswer}
      onUseAnswers={() => polish(null)}
    />
  );

  if (session) {
    return (
      <>
        <PolishPanel
          key={session.round}
          session={session}
          originalText={story.originalText}
          busy={busy}
          error={error}
          onRetry={() => polish(lastFeedback)}
          onRedraft={polish}
          onSave={save}
          onDiscard={discard}
          saving={saving}
          saveError={saveError}
          onDismissSaveError={() => setSaveError(null)}
          unlimited={Boolean(user?.isAdmin)}
        />
        {qa}
      </>
    );
  }

  return (
    <>
    <section aria-labelledby="coach-title" className="rounded-md border border-border bg-surface p-4" data-testid="story-coach">
      <h2 id="coach-title" className="text-[17px] font-semibold">AI story coach</h2>
      {noBudget ? (
        <p className="mt-1 text-[15px] text-muted" data-testid="coach-unavailable">
          {notConfigured
            ? user?.isAdmin
              ? "AI isn't set up on this server yet. Add ANTHROPIC_API_KEY to both Railway services (web and worker), then redeploy."
              : "AI isn't set up on this server yet. The administrator needs to add the Anthropic API key."
            : user?.isAdmin
              ? "Your AI budget is $0 a day. Open Admin → Users and set your budget, or clear it to use the admin default."
              : "AI help isn't available on your account today. An administrator can turn it on."}
        </p>
      ) : (
        <>
          <p className="mt-1 text-[15px] text-muted">The AI shapes your words into a STAR story. It doesn&apos;t add facts, and it flags anything that isn&apos;t in your words. Your original words are always kept.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button onClick={() => polish(null)} loading={busy} loadingLabel="Drafting…" disabled={dirty || noAnswer}>
              {hasStar ? "Polish again" : "Make it a story with AI"}
            </Button>
            {noAnswer && !dirty ? <p className="text-[14px] text-muted">Write your answer first.</p> : dirty ? <p className="text-[14px] text-muted">Save your changes first.</p> : null}
          </div>
          {progress}
        </>
      )}
      {error ? <ErrorAlert error={error} onRetry={() => polish(lastFeedback)} onDismiss={() => setError(null)} className="mt-3" /> : null}
      {story.canUndoPolish ? (
        <Alert tone="neutral" compact className="mt-3" action={{ label: undoing ? "Undoing…" : "Undo polish", onClick: undo, disabled: undoing }}>
          The STAR fields came from an AI draft. You can go back to the version before it.
        </Alert>
      ) : null}
    </section>
    {qa}
    </>
  );
}
