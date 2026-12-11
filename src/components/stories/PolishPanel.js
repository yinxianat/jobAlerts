"use client";
/**
 * The AI story coach panel (TEAM-BRIEF SB2-5): "Your words" next to "AI draft (STAR)" (stacked on a
 * phone), changed phrases highlighted with a "Why?" note, new-claim warnings with [Keep] [Remove], the
 * AI's questions, "What do you think?" feedback (chips, text, voice) with [Redraft], and the footer:
 * [Save to Story Bank] (blocked while a claim is unresolved), [Discard] and "Round n of 6".
 * Coach v2 (2026-12-10): "What the coach sees" (strengths and gaps in the raw story), "Sentences you
 * could add" (blanks ___ for facts only the user knows; [Use in feedback] puts one in the feedback box),
 * and "Topics" (interview questions this story answers, and other stories to write with [Write it]).
 * All AI output is React text with pre-line: no markdown, no links.
 */
import { Fragment, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { storyTagLabel } from "#lib/catalog/stories.js";
import { highlightSegments } from "#lib/stories/highlight.js";
import { BLANK, FEEDBACK_CHIPS, FEEDBACK_TEXT_MAX, POLISH_MAX_ROUNDS, unresolvedCount } from "#lib/stories/polish-shared.js";
import Alert from "@/components/ui/Alert.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextArea } from "@/components/ui/Field.js";
import { Badge } from "@/components/ui/Misc.js";
import Icon from "@/components/ui/icons.js";
import { ToggleChip } from "./StoryChips.js";
import VoiceInput from "./VoiceInput.js";

const DRAFT_PARTS = [
  ["title", "Title"],
  ["situation", "Situation"],
  ["task", "Task"],
  ["action", "Action"],
  ["result", "Result"],
  ["impact", "Impact"],
];
const PART_LABEL = Object.fromEntries(DRAFT_PARTS);

function DraftText({ text, changes, claims, openWhy, setOpenWhy }) {
  const segments = useMemo(() => highlightSegments(text, { changes, claims }), [text, changes, claims]);
  return (
    <p className="pre-line break-anywhere">
      {segments.map((s, i) => {
        if (s.kind === "claim") {
          return (
            <mark key={i} className="rounded-sm bg-warning-soft px-0.5 text-text underline decoration-warning decoration-2" data-testid="claim-mark">
              {s.text}
            </mark>
          );
        }
        if (s.kind === "change") {
          const open = openWhy === s.ref;
          return (
            <Fragment key={i}>
              <button
                type="button"
                aria-expanded={open}
                title="Why was this changed?"
                onClick={() => setOpenWhy(open ? null : s.ref)}
                className="rounded-sm bg-accent-soft px-0.5 text-left text-text hover:underline"
              >
                {s.text}
              </button>
              {open ? <span className="ml-1 rounded-sm bg-surface-2 px-1.5 py-0.5 text-[13px] text-muted">Why? {changes[s.ref]?.why}</span> : null}
            </Fragment>
          );
        }
        return <Fragment key={i}>{s.text}</Fragment>;
      })}
    </p>
  );
}

/**
 * @param {{session:object, originalText:string, busy:boolean, error:any, onRetry:() => void,
 *   onRedraft:(feedback:{chips:string[], text:string|null}) => void, onSave:(choice:{round:number, keep:string[], remove:string[]}) => void,
 *   onDiscard:() => void, saving:boolean, saveError:any, onDismissSaveError:() => void, unlimited?:boolean}} props
 *   `unlimited`: an admin, exempt from the 6-round limit (ADMIN LIMIT POLICY)
 */
export default function PolishPanel({ session, originalText, busy, error, onRetry, onRedraft, onSave, onDiscard, saving, saveError, onDismissSaveError, unlimited = false }) {
  const round = session.rounds[session.rounds.length - 1];
  const draft = round.draft;
  const claims = round.newClaims ?? [];
  const [decisions, setDecisions] = useState({});
  const [chips, setChips] = useState([]);
  const [text, setText] = useState("");
  const [openWhy, setOpenWhy] = useState(null);
  const [feedbackError, setFeedbackError] = useState("");
  const feedbackRef = useRef(null);
  const review = draft.review ?? { strengths: [], gaps: [] };
  const suggestions = draft.textSuggestions ?? [];
  const interviewQuestions = draft.interviewQuestions ?? [];
  const relatedTopics = draft.relatedTopics ?? [];
  const applySuggestion = (s) => {
    const line = `${PART_LABEL[s.part] ?? "Add"}: ${s.text}`;
    setText((x) => (x.trim() ? `${x.trimEnd()}\n${line}` : line).slice(0, FEEDBACK_TEXT_MAX));
    setFeedbackError("");
    // Put the cursor on the first blank so the user can type the fact straight away.
    requestAnimationFrame(() => {
      const el = feedbackRef.current;
      if (!el) return;
      el.focus();
      const at = el.value.lastIndexOf(line) + line.indexOf(BLANK);
      if (at >= 0 && line.includes(BLANK)) el.setSelectionRange(at, at + BLANK.length);
    });
  };
  const left = unresolvedCount(claims, decisions);
  const atLimit = !unlimited && session.round >= POLISH_MAX_ROUNDS;
  const roundLabel = unlimited ? `Round ${session.round}` : `Round ${session.round} of ${session.maxRounds}`;

  const decide = (claim, d) => setDecisions((x) => ({ ...x, [claim.text]: x[claim.text] === d ? undefined : d }));
  const redraft = () => {
    if (!chips.length && !text.trim()) {
      setFeedbackError("Pick a chip or write what to change.");
      return;
    }
    if (text.includes(BLANK)) {
      setFeedbackError(`Replace each ${BLANK} with your own detail, or delete it.`);
      feedbackRef.current?.focus();
      return;
    }
    setFeedbackError("");
    onRedraft({ chips, text: text.trim() || null });
  };
  const save = () => {
    const keep = claims.filter((c) => decisions[c.text] === "keep").map((c) => c.text);
    const remove = claims.filter((c) => decisions[c.text] === "remove").map((c) => c.text);
    onSave({ round: session.round, keep, remove });
  };

  return (
    <section aria-labelledby="polish-title" className="rounded-md border border-accent/40 bg-surface p-4 shadow-1" data-testid="polish-panel">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="polish-title" className="text-[20px] font-semibold">AI story coach</h2>
        <p className="text-[14px] text-muted tabular" data-testid="polish-round">
          {roundLabel}
        </p>
      </div>

      {review.strengths.length || review.gaps.length ? (
        <div className="mt-4 grid gap-3 md:grid-cols-2" data-testid="coach-review">
          <h3 className="sr-only">What the coach sees in your words</h3>
          {review.strengths.length ? (
            <div className="min-w-0 rounded-sm border border-success/30 bg-success-soft p-3">
              <h4 className="mb-1 text-[14px] font-semibold">Already strong</h4>
              <ul className="space-y-1 text-[15px]">
                {review.strengths.map((s, i) => (
                  <li key={i} className="flex gap-2 break-anywhere">
                    <Icon name="check" size={18} className="mt-0.5 text-success" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {review.gaps.length ? (
            <div className="min-w-0 rounded-sm border border-info/30 bg-info-soft p-3">
              <h4 className="mb-1 text-[14px] font-semibold">What an interviewer will miss</h4>
              <ul className="space-y-1 text-[15px]">
                {review.gaps.map((s, i) => (
                  <li key={i} className="flex gap-2 break-anywhere">
                    <Icon name="info" size={18} className="mt-0.5 text-info" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div className="min-w-0 rounded-sm border border-border bg-surface-2 p-3">
          <h3 className="mb-2 text-[14px] font-semibold uppercase tracking-wide text-muted">Your words</h3>
          <p className="pre-line break-anywhere text-[15px]">{originalText}</p>
          {round.feedback?.text ? (
            <>
              <h4 className="mb-1 mt-3 text-[13px] font-semibold text-muted">Your feedback this round</h4>
              <p className="pre-line break-anywhere text-[15px]">{round.feedback.text}</p>
            </>
          ) : null}
        </div>
        <div className="min-w-0 rounded-sm border border-border p-3" data-testid="polish-draft">
          <h3 className="mb-2 text-[14px] font-semibold uppercase tracking-wide text-muted">AI draft (STAR)</h3>
          <dl className="space-y-2 text-[15px]">
            {DRAFT_PARTS.filter(([k]) => draft[k]).map(([k, label]) => (
              <div key={k}>
                <dt className="text-[13px] font-semibold text-muted">{label}</dt>
                <dd>
                  <DraftText text={draft[k]} changes={round.draft.changes ?? []} claims={claims} openWhy={openWhy} setOpenWhy={setOpenWhy} />
                </dd>
              </div>
            ))}
          </dl>
          {draft.suggestedTags?.length ? (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
              Tags to add:
              {draft.suggestedTags.map((t) => (
                <Badge key={t}>{storyTagLabel(t)}</Badge>
              ))}
            </div>
          ) : null}
          {draft.changes?.length ? (
            <details className="mt-3 text-[14px]">
              <summary className="min-h-[44px] cursor-pointer py-2 font-semibold">What changed and why ({draft.changes.length})</summary>
              <ul className="space-y-1.5">
                {draft.changes.map((c, i) => (
                  <li key={i} className="break-anywhere">
                    <span className="font-semibold">{c.after || "(removed)"}</span>
                    <span className="text-muted"> · Why? {c.why}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      </div>

      {round.judgeUnavailable ? (
        <Alert tone="warning" className="mt-4" title="The second check didn't run">
          We couldn&apos;t double-check this draft with a second AI. Read it carefully for anything you didn&apos;t say.
        </Alert>
      ) : null}

      {claims.length ? (
        <div className="mt-4" data-testid="polish-claims">
          <h3 className="mb-2 font-semibold">Check these before saving</h3>
          <ul className="space-y-2">
            {claims.map((c) => (
              <li key={c.text} className="flex flex-wrap items-center gap-2 rounded-sm border border-warning/40 bg-warning-soft p-2" data-testid="claim-chip">
                <p className="min-w-0 flex-1 break-anywhere text-[15px]">
                  &lsquo;{c.text}&rsquo; isn&apos;t in your words.
                  {c.source === "judge" ? <span className="ml-1 text-[13px] text-muted">(found by the AI check)</span> : null}
                </p>
                <ToggleChip pressed={decisions[c.text] === "keep"} onClick={() => decide(c, "keep")}>Keep</ToggleChip>
                <ToggleChip pressed={decisions[c.text] === "remove"} onClick={() => decide(c, "remove")}>Remove</ToggleChip>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {draft.questions?.length ? (
        <p className="mt-4 text-[15px]">
          The coach has {draft.questions.length === 1 ? "a question" : `${draft.questions.length} questions`} for you.{" "}
          <a href="#qa-title" className="font-semibold">Answer in Coach questions below</a>. Your answers count as your own words.
        </p>
      ) : null}

      {suggestions.length ? (
        <div className="mt-4" data-testid="coach-suggestions">
          <h3 className="mb-1 font-semibold">Sentences you could add</h3>
          <p className="mb-2 text-[13px] text-muted">Fill each {BLANK} with your own detail. The coach never fills them for you.</p>
          <ul className="space-y-2">
            {suggestions.map((s, i) => (
              <li key={i} className="flex flex-col gap-2 rounded-sm border border-border bg-surface-2 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <Badge tone="neutral">{PART_LABEL[s.part] ?? s.part}</Badge>
                  <p className="mt-1 break-anywhere text-[15px] font-semibold">{s.text}</p>
                  {s.why ? <p className="text-[13px] text-muted break-anywhere">{s.why}</p> : null}
                </div>
                <Button variant="secondary" onClick={() => applySuggestion(s)} disabled={busy} className="w-full sm:w-auto">
                  Use in feedback
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {interviewQuestions.length || relatedTopics.length ? (
        <div className="mt-4 grid gap-3 md:grid-cols-2" data-testid="coach-topics">
          {interviewQuestions.length ? (
            <div className="min-w-0">
              <h3 className="mb-1 font-semibold">Good for these interview questions</h3>
              <ul className="list-disc space-y-1 pl-5 text-[15px]">
                {interviewQuestions.map((q, i) => (
                  <li key={i} className="break-anywhere">{q}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {relatedTopics.length ? (
            <div className="min-w-0">
              <h3 className="mb-1 font-semibold">Other stories to write</h3>
              <ul className="space-y-1 text-[15px]">
                {relatedTopics.map((t, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-x-2 break-anywhere">
                    <span className="min-w-0 flex-1">{t}</span>
                    <Link href={`/stories?topic=${encodeURIComponent(t)}`} className="inline-flex min-h-[44px] items-center font-semibold">
                      Write it
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      <fieldset className="mt-5 border-t border-border pt-4" disabled={busy}>
        <legend className="sr-only">Feedback</legend>
        <h3 className="mb-2 font-semibold">What do you think?</h3>
        <div className="mb-3 flex flex-wrap gap-2">
          {FEEDBACK_CHIPS.map((c) => (
            <ToggleChip key={c.key} pressed={chips.includes(c.key)} onClick={() => setChips((x) => (x.includes(c.key) ? x.filter((k) => k !== c.key) : [...x, c.key]))}>
              {c.label}
            </ToggleChip>
          ))}
        </div>
        <TextArea
          ref={feedbackRef}
          label="Tell the AI what to change (optional)"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setFeedbackError("");
          }}
          maxLength={FEEDBACK_TEXT_MAX}
          minHeight={72}
          placeholder="e.g. It was 3 engineers, and I wrote the migration plan."
          error={feedbackError || undefined}
          helper="Facts you add here count as your own words."
        />
        <div className="mt-2">
          <VoiceInput label="Speak feedback" onAppend={(t) => setText((x) => (x ? `${x} ${t}` : t))} />
        </div>
        {error ? <ErrorAlert error={error} onRetry={onRetry} className="mt-3" context="save" /> : null}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="secondary" onClick={redraft} loading={busy} loadingLabel="Drafting…" disabled={atLimit}>
            Redraft
          </Button>
          {busy ? <p className="text-[14px] text-muted" role="status">Drafting your story… usually under 30 seconds.</p> : null}
          {atLimit ? <p className="text-[14px] text-muted">This draft has had {POLISH_MAX_ROUNDS} rounds. Save it or discard it.</p> : null}
        </div>
      </fieldset>

      {saveError ? <ErrorAlert error={saveError} context="save" onRetry={save} onDismiss={onDismissSaveError} className="mt-4" /> : null}
      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <Button onClick={save} disabled={left > 0 || busy} loading={saving} loadingLabel="Saving…">
          Save to Story Bank
        </Button>
        <Button variant="text" onClick={onDiscard} disabled={busy || saving}>
          Discard
        </Button>
        <p className="min-w-0 basis-full text-[14px] text-muted sm:basis-auto sm:flex-1" role="status">
          {left > 0 ? `Resolve ${left} highlighted claim${left === 1 ? "" : "s"} first.` : "Saving replaces the STAR fields. Your original words are kept."}
        </p>
        <p className="text-[14px] text-muted tabular">{roundLabel}</p>
      </div>
    </section>
  );
}
