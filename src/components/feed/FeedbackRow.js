"use client";
/**
 * "Was this useful?" (DQ-1): Relevant / Somewhat / Not relevant, then optional reason chips and a comment
 * (≤ 500). One feedback per question, editable later. Every error shows copy and a retry.
 */
import { useState } from "react";
import { api } from "#lib/client/api.js";
import { FEEDBACK_REASONS, FEEDBACK_REASON_LABEL, FEED_LIMITS, FEED_RELEVANCE, FEED_RELEVANCE_EMOJI, FEED_RELEVANCE_LABEL } from "#lib/catalog/feed.js";
import { validateFeedback } from "#lib/feed/validate.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextArea } from "@/components/ui/Field.js";
import { ToggleChip } from "@/components/stories/StoryChips.js";

/**
 * @param {{question:{id:string, feedback:object|null}, onSaved:(feedback:object) => void, startOpen?:boolean, initialRelevance?:string}} props
 */
export default function FeedbackRow({ question, onSaved, startOpen = false, initialRelevance }) {
  const saved = question.feedback;
  const [editing, setEditing] = useState(startOpen || !saved);
  const [relevance, setRelevance] = useState(saved?.relevance ?? initialRelevance ?? null);
  const [reasons, setReasons] = useState(saved?.reasons ?? []);
  const [comment, setComment] = useState(saved?.comment ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [fieldError, setFieldError] = useState(null);

  async function submit() {
    const body = { relevance, reasons, comment };
    const v = validateFeedback(body);
    if (!v.ok) return setFieldError(v);
    setFieldError(null);
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/api/feed/questions/${encodeURIComponent(question.id)}/feedback`, { method: "PUT", body: v.data });
      onSaved(r.feedback);
      setEditing(false);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (!editing && saved) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-[14px] text-muted" data-testid="feedback-saved">
        <span>
          Your feedback: {FEED_RELEVANCE_EMOJI[saved.relevance]} {FEED_RELEVANCE_LABEL[saved.relevance]}
          {saved.reasons.length ? ` · ${saved.reasons.map((r) => FEEDBACK_REASON_LABEL[r]).join(", ")}` : ""}
        </span>
        <Button variant="text" onClick={() => setEditing(true)}>
          Edit feedback
        </Button>
      </div>
    );
  }

  const over = comment.length > FEED_LIMITS.commentMax;
  return (
    <fieldset className="rounded-md border border-border bg-surface-2 p-3" data-testid="feedback-row">
      <legend className="sr-only">Feedback on this question</legend>
      <p className="mb-2 text-[14px] font-semibold">Was this useful?</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="How relevant was this question?">
        {FEED_RELEVANCE.map((r) => (
          <ToggleChip key={r} pressed={relevance === r} onClick={() => setRelevance(r)}>
            <span aria-hidden="true">{FEED_RELEVANCE_EMOJI[r]}</span> {FEED_RELEVANCE_LABEL[r]}
          </ToggleChip>
        ))}
      </div>
      {fieldError?.field === "relevance" ? <p className="mt-1 text-[14px] text-danger">{fieldError.message}</p> : null}
      {relevance ? (
        <>
          <p className="mb-1.5 mt-3 text-[14px] text-muted">Why? (optional)</p>
          <div className="flex flex-wrap gap-2">
            {FEEDBACK_REASONS.map((r) => (
              <ToggleChip key={r} pressed={reasons.includes(r)} onClick={() => setReasons((xs) => (xs.includes(r) ? xs.filter((x) => x !== r) : [...xs, r]))}>
                {FEEDBACK_REASON_LABEL[r]}
              </ToggleChip>
            ))}
          </div>
          <TextArea
            className="mt-3"
            label="Comment (optional)"
            helper="Tell us what to ask more or less of. We use this to steer your next questions."
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            minHeight={64}
            maxLength={FEED_LIMITS.commentMax + 50}
            error={fieldError?.field === "comment" ? fieldError.message : over ? `Keep your comment under ${FEED_LIMITS.commentMax} characters.` : undefined}
            counter={{ text: `${comment.length} / ${FEED_LIMITS.commentMax}`, over }}
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={submit} loading={busy} loadingLabel="Saving…" disabled={over}>
              Send feedback
            </Button>
            {saved ? (
              <Button variant="secondary" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
      {error ? <ErrorAlert className="mt-3" error={error} context="save" onRetry={submit} onDismiss={() => setError(null)} compact /> : null}
    </fieldset>
  );
}
