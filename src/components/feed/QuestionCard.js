"use client";
/**
 * One feed question (DQ-1): kind badge, theme chips, the question, "Why this question", the collapsible
 * "How to think about it" steps and "See an example answer" (always labelled "AI example, not your story"),
 * then [Answer now] (inline textarea + voice), [Save for later] and [Not for me] (dismiss + feedback).
 * Everything is React text with `pre-line`: no markdown, links or images from the model (DQ-6).
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { QUESTION_KIND_LABEL, storyTagLabel } from "#lib/catalog/stories.js";
import { AI_EXAMPLE_LABEL, FEED_ITEM_STATUS_VIEW, FEED_LEVEL_LABEL, FEED_LIMITS, LIBRARY_LABEL } from "#lib/catalog/feed.js";
import { validateSave } from "#lib/feed/validate.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextArea } from "@/components/ui/Field.js";
import { Badge } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import VoiceInput from "@/components/stories/VoiceInput.js";
import { useStoryCoachPref } from "@/components/stories/useStoryCoachPref.js";
import FeedbackRow from "./FeedbackRow.js";

function Collapsible({ summary, children, testId }) {
  return (
    <details className="group rounded-md border border-border" data-testid={testId}>
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 px-3 text-[15px] font-semibold [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">
          ›
        </span>
        {summary}
      </summary>
      <div className="px-3 pb-3">{children}</div>
    </details>
  );
}

/**
 * @param {{question:object, onChange:(q:object) => void, showDate?:boolean}} props
 */
export default function QuestionCard({ question: q, onChange, showDate = false }) {
  const { toast } = useToast();
  const router = useRouter();
  const coach = useStoryCoachPref();
  const [mode, setMode] = useState(null); // null | "answer" | "feedback"
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(null); // "save" | "later" | "dismiss" | "undo"
  const [error, setError] = useState(null);
  const [answerError, setAnswerError] = useState(null);
  const [retry, setRetry] = useState(null);

  const kindLabel = QUESTION_KIND_LABEL[q.kind] ?? q.kind;
  const status = FEED_ITEM_STATUS_VIEW[q.status] ?? FEED_ITEM_STATUS_VIEW.NEW;
  const saved = q.status === "SAVED" || q.status === "ANSWERED";
  const dismissed = q.status === "DISMISSED";

  async function run(kind, fn) {
    setBusy(kind);
    setError(null);
    setRetry(() => () => run(kind, fn));
    try {
      await fn();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  const doSave = (withAnswer) =>
    run(withAnswer ? "save" : "later", async () => {
      const body = withAnswer ? { answer } : {};
      if (withAnswer) {
        const v = validateSave(body);
        if (!v.ok) return setAnswerError(v.message);
        if (!v.answer) return setAnswerError("Write a few words first, or choose Save for later.");
      }
      setAnswerError(null);
      const r = await api(`/api/feed/questions/${encodeURIComponent(q.id)}/save`, { method: "POST", body });
      onChange(r.question);
      setMode(null);
      setAnswer("");
      // With the AI story coach on (the default), offer it right away; the feed stays put so you can keep going.
      const storyId = r.question?.storyId;
      const coachAction = withAnswer && storyId && coach.auto ? { label: "Polish with AI coach", onClick: () => router.push(`/stories/${encodeURIComponent(storyId)}?polish=1`) } : undefined;
      toast({ message: withAnswer ? "Your answer is saved in your Story Bank." : "Saved to your Story Bank. Answer it when you're ready.", tone: "success", ...(coachAction ? { action: coachAction, duration: 8000 } : {}) });
    });

  const setStatus = (next) =>
    run(next === "DISMISSED" ? "dismiss" : "undo", async () => {
      const r = await api(`/api/feed/questions/${encodeURIComponent(q.id)}`, { method: "PATCH", body: { status: next } });
      onChange(r.question);
      setMode(next === "DISMISSED" && !q.feedback ? "feedback" : null);
    });

  const answerOver = answer.length > FEED_LIMITS.answerMax;

  return (
    <li className={`rounded-md border border-border bg-surface p-4 shadow-1 ${dismissed ? "opacity-80" : ""}`} data-testid="feed-question" data-status={q.status}>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone={q.kind === "TECHNICAL" ? "info" : "accent"}>{kindLabel}</Badge>
        {q.tags.map((t) => (
          <Badge key={t} tone="neutral">
            {storyTagLabel(t)}
          </Badge>
        ))}
        {q.level ? <Badge tone="muted">{FEED_LEVEL_LABEL[q.level] ?? q.level}</Badge> : null}
        {q.source === "library" ? <Badge tone="muted">{LIBRARY_LABEL}</Badge> : <Badge tone="muted">AI-generated</Badge>}
        {q.status !== "NEW" ? <Badge tone={status.tone}>{status.label}</Badge> : null}
        {showDate ? <span className="text-[13px] text-muted">{q.localDate}</span> : null}
      </div>

      <h3 className="pre-line mt-2 text-[18px] font-semibold leading-snug break-anywhere">{q.text}</h3>

      {dismissed ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="text-[14px] text-muted">You marked this as not for you.</p>
          <Button variant="text" onClick={() => setStatus("NEW")} loading={busy === "undo"}>
            Undo
          </Button>
        </div>
      ) : (
        <>
          {q.whyAsked ? (
            <p className="pre-line mt-2 text-[15px] text-muted break-anywhere">
              <span className="font-semibold text-text">Why this question: </span>
              {q.whyAsked}
            </p>
          ) : null}
          <div className="mt-3 flex flex-col gap-2">
            {q.steps.length ? (
              <Collapsible summary="How to think about it" testId="feed-steps">
                <ol className="ml-5 list-decimal space-y-1 text-[15px]">
                  {q.steps.map((s, i) => (
                    <li key={i} className="pre-line break-anywhere">
                      {s}
                    </li>
                  ))}
                </ol>
                {q.followUps.length ? (
                  <>
                    <p className="mt-3 text-[14px] font-semibold">Follow-ups you might get</p>
                    <ul className="ml-5 list-disc space-y-1 text-[15px]">
                      {q.followUps.map((s, i) => (
                        <li key={i} className="pre-line break-anywhere">
                          {s}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </Collapsible>
            ) : null}
            {q.exampleAnswer ? (
              <Collapsible summary="See an example answer" testId="feed-example">
                <p className="mb-2">
                  <Badge tone="warning">{AI_EXAMPLE_LABEL}</Badge>
                </p>
                <p className="pre-line text-[15px] break-anywhere">{q.exampleAnswer}</p>
                <p className="mt-2 text-[13px] text-muted">This example is invented. It is never copied into your Story Bank; your answer should be your own.</p>
              </Collapsible>
            ) : null}
          </div>
        </>
      )}

      {saved ? (
        <p className="mt-3 flex flex-wrap items-center gap-2 text-[14px]">
          <span>{q.status === "ANSWERED" ? "Answered and saved in your Story Bank." : "Saved in your Story Bank. Not answered yet."}</span>
          {q.storyId ? (
            <Link href={`/stories/${encodeURIComponent(q.storyId)}`} className="inline-flex min-h-[44px] items-center font-semibold">
              {q.status === "ANSWERED" ? "Open story" : "Answer it now"}
            </Link>
          ) : null}
        </p>
      ) : null}

      {mode === "answer" ? (
        <div className="mt-3 rounded-md border border-border bg-surface-2 p-3" data-testid="feed-answer">
          <TextArea
            label="Your answer"
            helper="In your own words. A rough draft is fine; you can polish it in the Story Bank."
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            minHeight={120}
            error={answerError ?? (answerOver ? `Keep your answer under ${FEED_LIMITS.answerMax.toLocaleString("en-US")} characters.` : undefined)}
            counter={answer.length > FEED_LIMITS.answerMax * 0.8 ? { text: `${answer.length} / ${FEED_LIMITS.answerMax}`, over: answerOver } : undefined}
            autoFocus
          />
          <div className="mt-2">
            <VoiceInput label="Speak your answer" onAppend={(t) => setAnswer((a) => (a.trim() ? `${a.trimEnd()} ${t}` : t))} />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => doSave(true)} loading={busy === "save"} loadingLabel="Saving…" disabled={answerOver}>
              Save answer
            </Button>
            <Button variant="secondary" onClick={() => setMode(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {!saved && !dismissed && mode !== "answer" ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => setMode("answer")}>Answer now</Button>
          <Button variant="secondary" onClick={() => doSave(false)} loading={busy === "later"} loadingLabel="Saving…">
            Save for later
          </Button>
          <Button variant="tertiary" onClick={() => setStatus("DISMISSED")} loading={busy === "dismiss"}>
            Not for me
          </Button>
        </div>
      ) : null}

      {error ? <ErrorAlert className="mt-3" error={error} context="save" onRetry={retry ?? undefined} onDismiss={() => setError(null)} compact /> : null}

      <div className="mt-3">
        {mode === "feedback" || q.feedback ? (
          <FeedbackRow
            question={q}
            startOpen={mode === "feedback"}
            initialRelevance={dismissed ? "NOT_RELEVANT" : undefined}
            onSaved={(feedback) => {
              onChange({ ...q, feedback });
              setMode(null);
              toast({ message: "Thanks. We'll use this to pick your next questions.", tone: "success" });
            }}
          />
        ) : (
          <Button variant="text" onClick={() => setMode("feedback")}>
            Was this useful? Give feedback
          </Button>
        )}
      </div>
    </li>
  );
}
