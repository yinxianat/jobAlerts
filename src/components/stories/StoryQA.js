"use client";
/**
 * Coach questions (owner request 2026-12-10). The coach asks follow-up questions about the story (from
 * the latest draft and from "Ask me more questions"); the user answers each one by typing or speaking,
 * can ask "Help me rephrase" (they review and can edit the wording, with anything they didn't say flagged),
 * and saves it. Saved answers are the user's own words: the next draft uses them. All AI text is React text.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "#lib/client/api.js";
import { ANSWER_LIMITS, questionKey } from "#lib/stories/answers-shared.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextArea } from "@/components/ui/Field.js";
import { useToast } from "@/components/ui/Toast.js";
import VoiceInput from "./VoiceInput.js";

function QuestionItem({ storyId, question, canAi, onSaved, onSkip }) {
  const base = `/api/stories/${encodeURIComponent(storyId)}/answers`;
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState("");
  const [rephrase, setRephrase] = useState(null); // {text, why, newClaims}
  const [busy, setBusy] = useState(null); // "rephrase" | "save"
  const [error, setError] = useState(null);
  const [fieldError, setFieldError] = useState("");

  async function askRephrase() {
    if (!own.trim()) return setFieldError("Write or say your answer first.");
    setBusy("rephrase");
    setError(null);
    try {
      const r = await api(`${base}/rephrase`, { method: "POST", body: { question, answer: own }, timeoutMs: 45_000, redirectOn401: false });
      setRephrase(r);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  async function save(answer, originalAnswer) {
    if (!answer.trim()) return setFieldError("Write or say your answer first.");
    setBusy("save");
    setError(null);
    try {
      const r = await api(base, { method: "POST", body: { question, answer, ...(originalAnswer ? { originalAnswer } : {}) }, redirectOn401: false });
      onSaved(r);
    } catch (err) {
      if (err.field === "answer") setFieldError(err.message);
      else setError(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="rounded-sm border border-border bg-surface-2 p-3" data-testid="coach-question">
      <p className="break-anywhere font-semibold">{question}</p>
      {!open ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setOpen(true)}>Answer</Button>
          <Button variant="text" onClick={onSkip}>Skip</Button>
        </div>
      ) : (
        <div className="mt-2 space-y-2">
          <TextArea
            label="Your answer"
            helper="Your own words. Rough notes are fine."
            value={own}
            onChange={(e) => {
              setOwn(e.target.value);
              setFieldError("");
              if (rephrase) setRephrase(null);
            }}
            maxLength={ANSWER_LIMITS.answer}
            minHeight={80}
            error={fieldError || undefined}
          />
          <VoiceInput label="Speak your answer" onAppend={(t) => { setOwn((x) => (x.trim() ? `${x.trimEnd()} ${t}` : t)); setFieldError(""); setRephrase(null); }} />
          {rephrase ? (
            <div className="rounded-sm border border-accent/40 bg-surface p-3" data-testid="coach-rephrase">
              <TextArea
                label="Coach's wording (you can edit it)"
                value={rephrase.text}
                onChange={(e) => setRephrase({ ...rephrase, text: e.target.value })}
                maxLength={ANSWER_LIMITS.answer}
                minHeight={80}
                helper={rephrase.why || undefined}
              />
              {rephrase.newClaims?.length ? (
                <p className="mt-2 rounded-sm bg-warning-soft p-2 text-[14px]" role="note">
                  Check before saving: {rephrase.newClaims.map((c) => `‘${c}’`).join(", ")} {rephrase.newClaims.length === 1 ? "isn't" : "aren't"} in your answer.{" Edit it out unless it's true."}
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap gap-2">
                <Button onClick={() => save(rephrase.text, own)} loading={busy === "save"} loadingLabel="Saving…" disabled={busy === "rephrase"}>Save this version</Button>
                <Button variant="secondary" onClick={() => save(own)} disabled={Boolean(busy)}>Keep my words</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => save(own)} loading={busy === "save"} loadingLabel="Saving…" disabled={busy === "rephrase"}>Save answer</Button>
              {canAi ? (
                <Button variant="secondary" onClick={askRephrase} loading={busy === "rephrase"} loadingLabel="Rephrasing…" disabled={busy === "save"}>Help me rephrase</Button>
              ) : null}
              <Button variant="text" onClick={() => { setOpen(false); setFieldError(""); setError(null); }} disabled={Boolean(busy)}>Cancel</Button>
            </div>
          )}
          {error ? <ErrorAlert error={error} context="save" onRetry={rephrase || busy === "save" ? () => save(rephrase?.text ?? own, rephrase ? own : undefined) : askRephrase} onDismiss={() => setError(null)} compact /> : null}
        </div>
      )}
    </li>
  );
}

function SavedAnswer({ storyId, item, onChanged, onDeleted }) {
  const url = `/api/stories/${encodeURIComponent(storyId)}/answers/${encodeURIComponent(item.id)}`;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.answer);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function run(fn) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-sm border border-border p-3" data-testid="coach-answer">
      <p className="break-anywhere text-[14px] font-semibold text-muted">{item.question}</p>
      {editing ? (
        <div className="mt-2 space-y-2">
          <TextArea label="Your answer" hideLabel value={text} onChange={(e) => setText(e.target.value)} maxLength={ANSWER_LIMITS.answer} minHeight={72} />
          <div className="flex flex-wrap gap-2">
            <Button loading={busy} loadingLabel="Saving…" disabled={!text.trim()} onClick={() => run(async () => { const r = await api(url, { method: "PATCH", body: { answer: text } }); onChanged(r.answer); setEditing(false); })}>Save</Button>
            <Button variant="text" onClick={() => { setEditing(false); setText(item.answer); }} disabled={busy}>Cancel</Button>
          </div>
        </div>
      ) : (
        <>
          <p className="pre-line mt-1 break-anywhere text-[15px]">{item.answer}</p>
          {item.originalAnswer ? (
            <details className="mt-1 text-[14px]">
              <summary className="min-h-[44px] cursor-pointer py-2 text-muted">Your original words</summary>
              <p className="pre-line break-anywhere">{item.originalAnswer}</p>
            </details>
          ) : null}
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Button variant="text" onClick={() => setEditing(true)}>Edit</Button>
            {confirm ? (
              <>
                <span className="text-[14px]">Delete this answer?</span>
                <Button variant="danger-text" loading={busy} loadingLabel="Deleting…" onClick={() => run(async () => { await api(url, { method: "DELETE" }); onDeleted(item.id); })}>Delete</Button>
                <Button variant="text" onClick={() => setConfirm(false)} disabled={busy}>Keep</Button>
              </>
            ) : (
              <Button variant="danger-text" onClick={() => setConfirm(true)}>Delete</Button>
            )}
          </div>
        </>
      )}
      {error ? <ErrorAlert error={error} context="save" onDismiss={() => setError(null)} compact className="mt-2" /> : null}
    </li>
  );
}

/**
 * @param {{storyId:string, canAi:boolean, draftQuestions?:string[], draftAt?:string|null, busy?:boolean, dirty?:boolean, noAnswer?:boolean,
 *   onUseAnswers:() => void}} props `draftQuestions`/`draftAt` come from the latest polish round
 */
export default function StoryQA({ storyId, canAi, draftQuestions = [], draftAt = null, busy = false, dirty = false, noAnswer = false, onUseAnswers }) {
  const base = `/api/stories/${encodeURIComponent(storyId)}`;
  const { toast } = useToast();
  const [data, setData] = useState(null); // {answers, pending}
  const [loadError, setLoadError] = useState(null);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState(null);
  const [skipped, setSkipped] = useState([]);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setData(await api(`${base}/answers`));
    } catch (err) {
      setLoadError(err);
    }
  }, [base]);
  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  const questions = useMemo(() => {
    if (!data) return [];
    const done = new Set([...data.answers.map((a) => a.question), ...skipped].map(questionKey));
    const out = [];
    for (const q of [...draftQuestions, ...data.pending]) {
      const k = questionKey(q);
      if (!done.has(k)) {
        done.add(k);
        out.push(q);
      }
    }
    return out;
  }, [data, draftQuestions, skipped]);

  if (!data && !loadError) return null;

  async function askMore() {
    setAsking(true);
    setAskError(null);
    try {
      const r = await api(`${base}/questions`, { method: "POST", body: {}, timeoutMs: 60_000, redirectOn401: false });
      setData((d) => ({ ...d, pending: r.pending }));
      if (!r.added) toast({ message: "The coach has no new questions right now. Try again after you add more detail." });
    } catch (err) {
      setAskError(err);
    } finally {
      setAsking(false);
    }
  }

  async function skip(q) {
    setSkipped((s) => [...s, q]);
    try {
      const r = await api(`${base}/questions`, { method: "DELETE", body: { question: q } });
      setData((d) => ({ ...d, pending: r.pending }));
    } catch {
      // Hidden locally either way; it may come back after a reload.
    }
  }

  const answers = data?.answers ?? [];
  const newSinceDraft = answers.filter((a) => !draftAt || new Date(a.createdAt) > new Date(draftAt) || new Date(a.updatedAt) > new Date(draftAt)).length;

  return (
    <section aria-labelledby="qa-title" className="mt-4 rounded-md border border-border bg-surface p-4" data-testid="coach-qa">
      <h2 id="qa-title" className="text-[17px] font-semibold">Coach questions</h2>
      <p className="mt-1 text-[15px] text-muted">Answer in your own words, typing or speaking. The coach can help you say it better. Your answers are saved with this story and used in the next draft.</p>
      {loadError ? <ErrorAlert error={loadError} onRetry={load} className="mt-3" compact /> : null}

      {data ? (
        <>
          {questions.length ? (
            <ul className="mt-3 space-y-2">
              {questions.map((q) => (
                <QuestionItem
                  key={q}
                  storyId={storyId}
                  question={q}
                  canAi={canAi}
                  onSkip={() => skip(q)}
                  onSaved={(r) => {
                    setData((d) => ({ answers: [...d.answers, r.answer], pending: r.pending }));
                    toast({ message: "Answer saved ✓", tone: "success" });
                  }}
                />
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-[15px] text-muted">No open questions.</p>
          )}
          {canAi ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button variant="secondary" icon="plus" onClick={askMore} loading={asking} loadingLabel="Thinking of questions…" disabled={noAnswer || dirty}>
                Ask me more questions
              </Button>
              {dirty ? <p className="text-[14px] text-muted">Save your changes first.</p> : noAnswer ? <p className="text-[14px] text-muted">Write your story first.</p> : null}
            </div>
          ) : null}
          {askError ? <ErrorAlert error={askError} onRetry={askMore} onDismiss={() => setAskError(null)} className="mt-3" compact /> : null}

          {answers.length ? (
            <div className="mt-5">
              <h3 className="mb-2 font-semibold">Your answers ({answers.length})</h3>
              <ul className="space-y-2">
                {answers.map((a) => (
                  <SavedAnswer
                    key={a.id}
                    storyId={storyId}
                    item={a}
                    onChanged={(next) => setData((d) => ({ ...d, answers: d.answers.map((x) => (x.id === next.id ? next : x)) }))}
                    onDeleted={(id) => setData((d) => ({ ...d, answers: d.answers.filter((x) => x.id !== id) }))}
                  />
                ))}
              </ul>
              {canAi && newSinceDraft > 0 ? (
                <div className="mt-3 flex flex-col gap-3 rounded-sm bg-accent-soft p-3 sm:flex-row sm:items-center">
                  <p className="min-w-0 text-[15px] sm:flex-1">Put {newSinceDraft === 1 ? "your new answer" : `your ${newSinceDraft} new answers`} into the STAR story.</p>
                  <Button onClick={onUseAnswers} loading={busy} loadingLabel="Drafting…" disabled={dirty || noAnswer} className="w-full sm:w-auto">
                    Update the draft with my answers
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
