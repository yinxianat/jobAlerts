"use client";
/**
 * /mall/prep/[id], one Job prep (owner request 2026-12-18). What the job wants (from the details the user gave),
 * the questions to expect as cards (why they ask, what a strong answer shows, the skill cards it shows), then made-up
 * successful candidates: pick one to read their background, how they prepared, and their answer to every question,
 * with key phrases highlighted and listed (Listen, Save). The user reads and learns; they don't answer here. They
 * can ask for a new answer, a new candidate, or all new candidates.
 *
 * Writing happens in a background job and the page checks every 3 s; the questions show as soon as they're ready.
 */
import { Fragment, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ApiError, api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import { SKILL_CARD_BY_KEY } from "#lib/catalog/skill-cards.js";
import { highlightParts } from "#lib/mall/highlight.js";
import { phraseKey } from "#lib/practice/shared.js";
import Alert from "@/components/ui/Alert.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import Icon from "@/components/ui/icons.js";
import { ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import Avatar from "./Avatar.js";
import { PhraseRow, phraseCloze, useCanSpeak } from "./CardPage.js";
import MallTabs from "./MallTabs.js";
import { CardChip } from "./SamplesPage.js";
import { NoAi, useAiAccess, usePollWhileWorking, workerNoteFor } from "./aiShared.js";

const KIND_LABEL = { behavioral: "Behavioral", technical: "Technical", system_design: "System design", role_fit: "Why this role", company: "About the company" };
/** Codes after which trying the same ask again can't help. */
const NO_RETRY = new Set(["prep_part_gone", "prep_not_found", "ai_story_unavailable", "ai_not_configured", "ai_budget_reached", "prep_daily_limit"]);

function Highlighted({ text, phrases, testId }) {
  return (
    <p className="mt-2 whitespace-pre-line text-[16px] leading-relaxed" data-testid={testId}>
      {highlightParts(text, phrases).map((part, i) =>
        part.key ? (
          <mark key={i} className="rounded-sm bg-accent-soft px-0.5 font-semibold text-accent" data-testid="key-phrase">
            {part.text}
          </mark>
        ) : (
          <Fragment key={i}>{part.text}</Fragment>
        )
      )}
    </p>
  );
}

function List({ title, items, testId }) {
  return items?.length ? (
    <div className="mt-3" data-testid={testId}>
      <h3 className="text-[14px] font-semibold uppercase tracking-wide text-muted">{title}</h3>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[15px]">
        {items.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </div>
  ) : null;
}

function Analysis({ prep }) {
  const a = prep.analysis;
  if (!a) return null;
  return (
    <section className="rounded-md border border-border bg-surface p-4" aria-labelledby="prep-analysis-title" data-testid="prep-analysis">
      <h2 id="prep-analysis-title" className="text-[18px] font-semibold">
        What this job wants
      </h2>
      <p className="text-[14px] text-muted">
        {a.role}
        {a.level ? ` · ${a.level}` : ""}
        {a.company ? ` · ${a.company}` : ""}
      </p>
      <p className="mt-2 text-[15px]">{a.summary}</p>
      <List title="Must have" items={a.mustHaves} testId="prep-must" />
      <List title="Nice to have" items={a.niceToHaves} />
      <List title="About the company and interviews" items={a.companyNotes} />
      <details className="mt-3 text-[14px]">
        <summary className="cursor-pointer font-semibold text-accent">The job details you gave</summary>
        <p className="mt-2 max-h-64 overflow-auto whitespace-pre-line rounded-sm bg-surface-2 p-3">{prep.jdText}</p>
      </details>
    </section>
  );
}

function QuestionCard({ q, n }) {
  return (
    <li className="rounded-md border border-border bg-surface p-4" data-testid="prep-question" data-kind={q.kind}>
      <p className="text-[13px] font-semibold uppercase tracking-wide text-muted">
        Question {n} · {KIND_LABEL[q.kind] ?? "Question"}
      </p>
      <p className="mt-1 text-[17px] font-semibold">{q.text}</p>
      {q.why ? (
        <p className="mt-2 text-[15px]">
          <span className="font-semibold">Why they ask: </span>
          {q.why}
        </p>
      ) : null}
      {q.lookFor ? (
        <p className="mt-1 text-[15px]">
          <span className="font-semibold">A strong answer shows: </span>
          {q.lookFor}
        </p>
      ) : null}
      {q.cards?.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Cards this question checks">
          {q.cards.map((k, i) => (
            <CardChip key={k} cardKey={k} main={i === 0} />
          ))}
        </div>
      ) : null}
    </li>
  );
}

function Answer({ q, n, answer, phrases, redo }) {
  const main = q.cards?.[0];
  const label = SKILL_CARD_BY_KEY[main]?.label ?? KIND_LABEL[q.kind] ?? "Answer";
  return (
    <li className="rounded-md border border-border bg-surface p-4" data-testid="prep-answer">
      <p className="text-[13px] font-semibold uppercase tracking-wide text-muted">
        Question {n} · {KIND_LABEL[q.kind] ?? "Question"}
      </p>
      <h4 className="mt-1 text-[17px] font-semibold">{q.text}</h4>
      {answer ? (
        <>
          <Highlighted text={answer.text} phrases={answer.phrases} testId="prep-answer-text" />
          {answer.why ? (
            <p className="mt-3 rounded-sm bg-surface-2 px-3 py-2 text-[14px]">
              <span className="font-semibold">Why it works: </span>
              {answer.why}
            </p>
          ) : null}
          {answer.phrases?.length ? (
            <div className="mt-3 rounded-md border border-accent/40 p-3" data-testid="prep-phrases">
              <p className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-accent">
                <Icon name="star" size={16} /> Key phrases to reuse
              </p>
              <ul className="mt-1">
                {answer.phrases.map((p) => (
                  <PhraseRow key={p} en={p} sub={null} help={phraseCloze(p, label)} note="Job prep phrase" saved={phrases.saved.has(phraseKey(p))} onSaved={phrases.markSaved} canSpeak={phrases.canSpeak} />
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : (
        <p className="mt-2 text-[15px] text-muted">No answer to this one yet.</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {SKILL_CARD_BY_KEY[main] ? (
          <Button variant="secondary" href={`/mall/${main}?q=${encodeURIComponent(q.text)}`}>
            Tell my version
          </Button>
        ) : null}
        {redo ? (
          <Button variant="text" icon="refresh" onClick={redo.onClick} loading={redo.loading} loadingLabel="Writing a new answer…" disabled={redo.disabled} aria-label={`${answer ? "New answer" : "Write an answer"} to question ${n}`}>
            {answer ? "New answer" : "Write an answer"}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export default function PrepPage({ id }) {
  const router = useRouter();
  const path = `/api/mall/prep/${id}`;
  const { status, data, error, refresh, setData } = useApi(path);
  const saved = useApi("/api/stories/phrases");
  const canSpeak = useCanSpeak();
  const { canAi, isAdmin } = useAiAccess();
  const [pickedId, setPickedId] = useState(null);
  const [busy, setBusy] = useState(null); // the ask being sent
  const [askError, setAskError] = useState(null); // {where, error}
  const [dismissed, setDismissed] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const [round, setRound] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [savedNow, setSavedNow] = useState(() => new Set());

  const prep = data?.prep ?? null;
  const working = prep?.status === "generating";
  const job = prep?.job ?? null;
  const stuck = working && prep.phase === "queued" && Number(prep.waitedMs) > 60_000;
  const spinning = working && !gaveUp && !stuck;

  usePollWhileWorking({
    path,
    working,
    round,
    onData: (res) => {
      setData(res);
      if (res.prep?.status !== "generating") {
        setDismissed(false);
        return "done";
      }
      return undefined;
    },
    onGaveUp: () => setGaveUp(true),
  });

  async function ask(body, where = "top") {
    setBusy(`${body.mode}:${body.candidateId ?? ""}:${body.questionId ?? ""}`);
    setAskError(null);
    setGaveUp(false);
    try {
      const res = await api(path, { method: "POST", body, redirectOn401: false });
      setData((d) => ({ ...d, prep: res.prep }));
    } catch (err) {
      setAskError({ where, error: err });
    } finally {
      setBusy(null);
    }
  }
  async function cancelJob() {
    setCancelling(true);
    setAskError(null);
    try {
      setData(await api(`${path}?job=1`, { method: "DELETE", redirectOn401: false }));
      setGaveUp(false);
    } catch (err) {
      setAskError({ where: "top", error: err });
    } finally {
      setCancelling(false);
    }
  }
  async function removePrep() {
    setDeleting(true);
    setAskError(null);
    try {
      await api(path, { method: "DELETE", redirectOn401: false });
      router.push("/mall/prep");
    } catch (err) {
      setAskError({ where: "delete", error: err });
      setDeleting(false);
    }
  }

  const questions = prep?.questions ?? [];
  const candidates = prep?.candidates ?? [];
  const candidate = candidates.find((c) => c.id === pickedId) ?? candidates[0] ?? null;
  const phrases = {
    saved: new Set([...(saved.data?.phrases ?? []).map((p) => phraseKey(p.en)), ...[...savedNow].map(phraseKey)]),
    markSaved: (en) => setSavedNow((s) => new Set(s).add(en)),
    canSpeak,
  };
  const disabled = working || Boolean(busy);
  const isLoading = (mode, candidateId = null, questionId = null) =>
    busy === `${mode}:${candidateId ?? ""}:${questionId ?? ""}` || (spinning && job?.mode === mode && (job.candidateId ?? null) === candidateId && (job.questionId ?? null) === questionId);
  const errorFor = (where, onRetry) =>
    askError?.where === where ? <ErrorAlert error={askError.error} onRetry={onRetry} onDismiss={() => setAskError(null)} compact className="mt-3" /> : null;

  const workingLabel = !questions.length
    ? "Reading the job and writing the questions"
    : job?.mode === "redo_answer"
      ? "Writing a new answer"
      : job?.mode === "redo_candidate"
        ? "Writing a new candidate"
        : "Writing the candidates and their answers";
  const failed = prep?.status === "failed" ? prep.failed : null;
  const retryFailed = failed && !NO_RETRY.has(prep.errorCode) && canAi ? () => ask({ mode: failed.mode, ...(failed.candidateId ? { candidateId: failed.candidateId } : {}), ...(failed.questionId ? { questionId: failed.questionId } : {}) }) : undefined;
  const workerNote = isAdmin ? workerNoteFor(data?.worker) : null;

  return (
    <div className="max-w-[860px]">
      <PageHeader title="Skill Mall" subtitle="Paste a job you want. See the questions they will likely ask, and how strong candidates would answer them." />
      <MallTabs current="/mall/prep" />
      <Link href="/mall/prep" className="mb-3 inline-flex min-h-[44px] items-center gap-1 text-[15px]">
        ← All job preps
      </Link>

      {status === "error" && !data ? <ErrorState title="We couldn't load this job prep." error={error} onRetry={refresh} /> : null}
      {!data && status !== "error" ? <Skeleton lines={6} height={22} label="Loading this job prep" /> : null}

      {prep ? (
        <div className="space-y-5">
          <h2 className="text-[22px] font-semibold" data-testid="prep-title">
            {prep.title}
          </h2>

          <div role="status" aria-live="polite">
            {spinning ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-accent-soft px-3 py-2" data-testid="prep-working">
                <p className="flex items-center gap-2 text-[15px] text-accent">
                  <Icon name="clock" size={18} />
                  <span>
                    {prep.phase === "queued" ? "Starting… " : `${workingLabel}… `}
                    This takes a minute or two. You can leave this page: it will be here when you come back.
                  </span>
                </p>
                <Button variant="text" onClick={cancelJob} loading={cancelling} loadingLabel="Cancelling…">
                  Cancel
                </Button>
              </div>
            ) : null}
            {working && stuck && !gaveUp ? (
              <Alert tone="warning" compact title="This hasn't started yet." action={{ label: "Cancel", onClick: cancelJob, disabled: cancelling }} secondaryAction={{ label: "Keep waiting", onClick: () => setRound((r) => r + 1) }}>
                <span data-testid="prep-stuck">{workerNote ?? "The background worker hasn't picked up this task yet. You can wait, or cancel and try again later. If this keeps happening, tell the administrator."}</span>
              </Alert>
            ) : null}
            {working && gaveUp ? (
              <Alert tone="warning" compact title="This is taking longer than usual." action={{ label: "Check again", onClick: () => { setGaveUp(false); setRound((r) => r + 1); } }} secondaryAction={{ label: "Cancel", onClick: cancelJob }}>
                Your job prep may still be on the way. Check again in a minute, or cancel and try again.
              </Alert>
            ) : null}
          </div>
          {errorFor("top", undefined)}
          {prep.status === "failed" && !dismissed && !askError ? (
            <div data-testid="prep-failed">
              <ErrorAlert error={new ApiError({ code: prep.errorCode || "prep_failed" })} onRetry={retryFailed} onDismiss={() => setDismissed(true)} compact />
            </div>
          ) : null}
          {!canAi ? <NoAi testId="prep-no-ai" /> : null}

          <Analysis prep={prep} />

          {questions.length ? (
            <section aria-labelledby="prep-questions-title">
              <h2 id="prep-questions-title" className="mb-2 text-[18px] font-semibold">
                Questions to expect
              </h2>
              <ol className="space-y-3" data-testid="prep-questions">
                {questions.map((q, i) => (
                  <QuestionCard key={q.id} q={q} n={i + 1} />
                ))}
              </ol>
            </section>
          ) : null}

          {questions.length ? (
            <section aria-labelledby="prep-candidates-title" data-testid="prep-candidates">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 id="prep-candidates-title" className="text-[18px] font-semibold">
                  How strong candidates answer
                </h2>
                {canAi && candidates.length ? (
                  <Button variant="secondary" icon="refresh" onClick={() => ask({ mode: "candidates" })} loading={isLoading("candidates")} loadingLabel="Writing new candidates…" disabled={disabled && !isLoading("candidates")}>
                    New candidates
                  </Button>
                ) : null}
              </div>
              <p className="flex items-center gap-2 text-[14px] text-muted" data-testid="prep-fictional">
                <Icon name="info" size={16} />
                These are made-up people who would do well in this interview. AI wrote their answers so you can see what a successful candidate prepares.
              </p>
              {!candidates.length && !working ? (
                <div className="mt-3">
                  <p className="text-[15px] text-muted">No candidates yet.</p>
                  {canAi ? (
                    <Button className="mt-2" onClick={() => ask({ mode: "candidates" })} loading={isLoading("candidates")} loadingLabel="Writing candidates…" disabled={disabled}>
                      Write candidates
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {candidates.length ? (
                <>
                  <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Candidates">
                    {candidates.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setPickedId(c.id)}
                        aria-pressed={c === candidate}
                        data-testid="prep-candidate-pick"
                        className={`inline-flex min-h-[56px] items-center gap-2 rounded-md border px-2 pr-3 text-left ${c === candidate ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2"}`}
                      >
                        <Avatar look={c.look} size={40} />
                        <span>
                          <span className="block text-[15px] font-semibold">{c.name}</span>
                          <span className="block text-[13px] text-muted">{c.role}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                  {candidate ? (
                    <section className="mt-4 space-y-4" aria-labelledby="prep-candidate-name" data-testid="prep-candidate">
                      <div className="flex items-start gap-4 rounded-md border border-border bg-surface p-4">
                        <Avatar look={candidate.look} size={72} />
                        <div className="min-w-0">
                          <h3 id="prep-candidate-name" className="text-[20px] font-semibold">
                            {candidate.name}
                          </h3>
                          <p className="text-[15px] text-muted">
                            {candidate.role}
                            {candidate.level ? ` · ${candidate.level}` : ""}
                          </p>
                          <p className="mt-2 text-[15px]">{candidate.background}</p>
                          {candidate.whyFit ? (
                            <p className="mt-1 text-[15px]">
                              <span className="font-semibold">Why they fit: </span>
                              {candidate.whyFit}
                            </p>
                          ) : null}
                          {candidate.prepared ? (
                            <p className="mt-1 text-[15px]" data-testid="prep-prepared">
                              <span className="font-semibold">How they prepared: </span>
                              {candidate.prepared}
                            </p>
                          ) : null}
                          {canAi ? (
                            <Button variant="text" icon="refresh" className="mt-2" onClick={() => ask({ mode: "redo_candidate", candidateId: candidate.id }, "candidate")} loading={isLoading("redo_candidate", candidate.id)} loadingLabel="Writing a new candidate…" disabled={disabled && !isLoading("redo_candidate", candidate.id)} aria-label={`New candidate instead of ${candidate.name}`}>
                              New candidate
                            </Button>
                          ) : null}
                          {errorFor("candidate", () => ask({ mode: "redo_candidate", candidateId: candidate.id }, "candidate"))}
                        </div>
                      </div>
                      <ol className="space-y-3" data-testid="prep-answers">
                        {questions.map((q, i) => {
                          const answer = candidate.answers.find((a) => a.questionId === q.id) ?? null;
                          const loading = isLoading("redo_answer", candidate.id, q.id);
                          return (
                            <Fragment key={q.id}>
                              <Answer
                                q={q}
                                n={i + 1}
                                answer={answer}
                                phrases={phrases}
                                redo={canAi ? { onClick: () => ask({ mode: "redo_answer", candidateId: candidate.id, questionId: q.id }, `answer:${q.id}`), loading, disabled: disabled && !loading } : null}
                              />
                              {errorFor(`answer:${q.id}`, () => ask({ mode: "redo_answer", candidateId: candidate.id, questionId: q.id }, `answer:${q.id}`))}
                            </Fragment>
                          );
                        })}
                      </ol>
                    </section>
                  ) : null}
                </>
              ) : null}
            </section>
          ) : null}

          <div className="border-t border-border pt-4">
            {confirmDelete ? (
              <span className="inline-flex flex-wrap items-center gap-2" role="group" aria-label="Delete this job prep?">
                <span className="text-[15px]">Delete this job prep? This can&apos;t be undone.</span>
                <Button variant="danger-text" onClick={removePrep} loading={deleting} loadingLabel="Deleting…">
                  Delete
                </Button>
                <Button variant="text" onClick={() => setConfirmDelete(false)} disabled={deleting}>
                  Keep
                </Button>
              </span>
            ) : (
              <Button variant="text" icon="trash" onClick={() => setConfirmDelete(true)}>
                Delete this job prep
              </Button>
            )}
            {errorFor("delete", removePrep)}
          </div>
        </div>
      ) : null}
    </div>
  );
}
