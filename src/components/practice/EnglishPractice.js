"use client";
/**
 * /stories/[id]/practice: English practice for one story (owner request 2026-12-15, TEAM-BRIEF "ENGLISH
 * PRACTICE BRIEF"). For a second-language speaker whose hardest part is finding the words:
 *   - Say it your way: write or speak in their first language, English, or both → [Make my English version].
 *   - Practice saying it: Read aloud → Fill the blanks → Keywords only → Tell it freely, checked by which key
 *     phrases they used (no AI cost). "Stuck on a word?" jumps to How do I say…?
 *   - Your English version: simple sentences with the meaning in their language, key phrases to save, tips.
 *   - How do I say…?: a word or phrase in their language → natural English options.
 * Phone first (PO review 2026-12-15): once a version exists, "Say it your way" collapses to one line and the
 * practice steps come first. All AI text is React text. Nothing here changes the story itself.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api } from "#lib/client/api.js";
import { useApi, useStoredState } from "#lib/client/hooks.js";
import { canSpeakAloud, speakAloud } from "#lib/client/speech.js";
import {
  DEFAULT_HELP_LANG, HELP_LANGUAGES, HELP_LANG_STORAGE, PRACTICE_LIMITS, PRACTICE_STEPS, STEP_COPY, blankSegments, isHelpLang, phraseKey, scoreAttempt, stepPass,
} from "#lib/practice/shared.js";
import Alert from "@/components/ui/Alert.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { SelectField, TextArea, TextField } from "@/components/ui/Field.js";
import Icon from "@/components/ui/icons.js";
import { ErrorState, FullPageError, Skeleton } from "@/components/ui/Misc.js";
import { Segmented } from "@/components/ui/Tabs.js";
import { useToast } from "@/components/ui/Toast.js";
import { useUser } from "@/components/app/UserContext.js";
import VoiceInput from "@/components/stories/VoiceInput.js";

const LANG_OPTIONS = Object.entries(HELP_LANGUAGES).map(([value, l]) => ({ value, label: l.label }));
const SLOW_AFTER_MS = 25_000;
const SAY_INPUT_ID = "how-do-i-say-input";
const shortName = (key) => (HELP_LANGUAGES[key] ?? HELP_LANGUAGES[DEFAULT_HELP_LANG]).label.split(" (")[0];

function BackLink({ id }) {
  return (
    <Link href={`/stories/${encodeURIComponent(id)}`} className="mb-3 inline-flex min-h-[44px] items-center gap-1 font-semibold no-underline">
      <Icon name="chevronLeft" size={20} />
      Back to the story
    </Link>
  );
}

function Section({ title, children, testId, id }) {
  return (
    <section id={id} className="scroll-mt-4 rounded-md border border-border bg-surface p-4" data-testid={testId}>
      <h2 className="text-[18px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Why AI help can't run, and what to do about it (the same copy everywhere on this page). */
function NoAiNote({ notConfigured, isAdmin, hasVersion, testId }) {
  return (
    <div className="mt-2 text-[15px] text-muted" data-testid={testId}>
      <p>
        {notConfigured
          ? isAdmin
            ? "AI isn't set up on this server yet. Add ANTHROPIC_API_KEY to both Railway services (web and worker), then redeploy."
            : "AI isn't set up on this server yet. The administrator needs to add the Anthropic API key."
          : isAdmin
            ? "Your AI budget is $0 a day."
            : "AI help isn't available on your account today. An administrator can turn it on."}
        {hasVersion ? " You can still practice the English version you already have." : ""}
      </p>
      {isAdmin && !notConfigured ? (
        <Link href="/admin" className="mt-1 inline-flex min-h-[44px] items-center font-semibold">Open Admin to set your AI budget</Link>
      ) : null}
    </div>
  );
}

/** A small "Listen" button that reads English aloud (hidden where the browser can't). */
function ListenButton({ text, label = "Listen", compact = false }) {
  const [playing, setPlaying] = useState(false);
  const ctl = useRef(null);
  const playingRef = useRef(false);
  const [can, setCan] = useState(false);
  useEffect(() => {
    queueMicrotask(() => setCan(canSpeakAloud()));
    // Stop on unmount only if this button is the one playing (don't cut off another button's audio).
    return () => {
      if (playingRef.current) ctl.current?.stop();
    };
  }, []);
  if (!can) return null;
  const set = (v) => {
    playingRef.current = v;
    setPlaying(v);
  };
  const toggle = () => {
    if (playing) {
      ctl.current?.stop();
      set(false);
      return;
    }
    set(true);
    const mine = speakAloud(text, { lang: "en-US", rate: 0.85 });
    ctl.current = mine;
    mine.done.then(() => {
      if (ctl.current === mine) set(false);
    });
  };
  return (
    <Button variant={compact ? "text" : "secondary"} onClick={toggle} aria-pressed={playing}>
      <span className="inline-flex items-center gap-1.5">
        <Icon name={playing ? "pause" : "play"} size={16} />
        {playing ? "Stop" : label}
      </span>
    </Button>
  );
}

function PhraseRow({ phrase, storyId, saved, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api("/api/stories/phrases", { method: "POST", body: { en: phrase.en, help: phrase.help, note: phrase.note || undefined, storyId }, redirectOn401: false });
      onSaved(phrase.en);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="rounded-sm border border-border bg-surface-2 p-3" data-testid="practice-phrase">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[16px] font-semibold break-anywhere">{phrase.en}</p>
          <p className="text-[15px] break-anywhere">{phrase.help}</p>
          {phrase.note ? <p className="mt-0.5 text-[14px] text-muted break-anywhere">{phrase.note}</p> : null}
        </div>
        <div className="flex items-center gap-1">
          <ListenButton text={phrase.en} compact />
          {saved ? (
            <span className="inline-flex min-h-[44px] items-center gap-1 px-2 text-[14px] font-semibold text-success">
              <Icon name="check" size={16} /> Saved
            </span>
          ) : (
            <Button variant="secondary" onClick={save} loading={busy} loadingLabel="Saving…">Save</Button>
          )}
        </div>
      </div>
      {error ? <ErrorAlert error={error} context="save" onRetry={save} onDismiss={() => setError(null)} compact className="mt-2" /> : null}
    </li>
  );
}

function StepPrompt({ step, practice, question }) {
  if (step === "read") {
    return (
      <ol className="space-y-1.5 text-[17px] leading-relaxed">
        {practice.sentences.map((s, i) => <li key={i} className="break-anywhere">{s.en}</li>)}
      </ol>
    );
  }
  if (step === "blanks") {
    return (
      <ol className="space-y-2 text-[17px] leading-relaxed">
        {practice.sentences.map((s, i) => (
          <li key={i} className="break-anywhere">
            {blankSegments(s.en, practice.phrases).map((seg, j) =>
              seg.type === "text" ? (
                <span key={j}>{seg.text}</span>
              ) : (
                <span key={j} className="mx-0.5 inline-block rounded-sm border border-dashed border-accent bg-accent-soft px-2 text-[15px] text-accent break-anywhere" title="Say this part in English">
                  {seg.help}
                </span>
              )
            )}
          </li>
        ))}
      </ol>
    );
  }
  if (step === "keywords") {
    return (
      <ul className="flex flex-wrap gap-2">
        {practice.phrases.map((p) => <li key={p.en} className="max-w-full rounded-full border border-border bg-surface-2 px-3 py-1 text-[16px] font-semibold break-anywhere">{p.en}</li>)}
      </ul>
    );
  }
  return (
    <div className="rounded-sm border border-border bg-surface-2 p-3">
      <p className="text-[13px] font-semibold uppercase tracking-wide text-muted">The interviewer asks</p>
      <p className="mt-1 text-[17px] font-semibold break-anywhere">{question || "Tell me about a challenge you handled at work."}</p>
    </div>
  );
}

function Ladder({ storyId, practice, question, onProgress, onStuck, onStale, carried }) {
  const done = (step) => (practice.progress?.[step]?.best ?? 0) >= stepPass(step);
  const firstOpen = PRACTICE_STEPS.find((s) => !done(s)) ?? "free";
  const [step, setStep] = useState(firstOpen);
  // After a reload for a changed version (onStale), the attempt carries over so it can be checked again.
  const [said, setSaid] = useState(carried ?? "");
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [checking, setChecking] = useState(false);
  const helpRef = useRef(null);
  const moveFocus = useRef(false);

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    helpRef.current?.focus();
  }, [step]);

  const changeStep = (s, { focus = false } = {}) => {
    moveFocus.current = focus;
    setStep(s);
    setSaid("");
    setResult(null);
    setError(null);
  };

  async function check(text = said) {
    if (!text.trim()) return;
    const r = scoreAttempt(practice.phrases, text);
    setResult(r);
    setChecking(true);
    setError(null);
    try {
      const res = await api(`/api/stories/${encodeURIComponent(storyId)}/practice/progress`, { method: "PUT", body: { step, score: r.score, generation: practice.generation }, redirectOn401: false });
      onProgress(res.progress, practice.generation);
    } catch (err) {
      // The English version was remade elsewhere (another tab, the phone): load the new one, keep the attempt.
      if (err.code === "practice_changed") return onStale(text);
      setError(err);
    } finally {
      setChecking(false);
    }
  }

  const index = PRACTICE_STEPS.indexOf(step);
  const next = PRACTICE_STEPS[index + 1];
  const best = practice.progress?.[step]?.best ?? 0;
  const pass = stepPass(step);
  const total = practice.phrases.length;
  const passed = result && result.score >= pass;
  const recall = step === "keywords" || step === "free";
  return (
    <Section title="Practice saying it" testId="practice-ladder" id="practice-ladder">
      <p className="mt-1 text-[15px] text-muted">Four steps, from reading to telling it freely. The check looks for the key phrases, not perfect grammar.</p>
      <ol className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Practice steps">
        {PRACTICE_STEPS.map((s, i) => {
          const current = s === step;
          return (
            <li key={s}>
              <button
                type="button"
                onClick={() => changeStep(s)}
                aria-current={current ? "step" : undefined}
                className={`flex min-h-[44px] w-full items-center gap-1.5 rounded-sm border px-2.5 py-1.5 text-left text-[14px] font-semibold ${
                  current ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-text hover:bg-surface-2"
                }`}
              >
                {done(s) ? <Icon name="check" size={16} /> : <span aria-hidden="true">{i + 1}.</span>}
                <span>{STEP_COPY[s].label}</span>
                {done(s) ? <span className="sr-only">(done)</span> : null}
              </button>
            </li>
          );
        })}
      </ol>
      {carried !== undefined ? (
        <Alert tone="info" compact className="mt-3">
          Your English version changed (maybe in another tab), so we loaded the new one. Your words are still below. Check again to save your score.
        </Alert>
      ) : null}
      <p ref={helpRef} tabIndex={-1} className="mt-3 text-[15px] focus:outline-none" data-testid="practice-step-help">
        <span className="font-semibold">Step {index + 1}: {STEP_COPY[step].label}.</span> {STEP_COPY[step].help}
      </p>
      <div className="mt-3">
        <StepPrompt step={step} practice={practice} question={question} />
      </div>
      {step === "read" ? <div className="mt-2"><ListenButton text={practice.sentences.map((s) => s.en).join(" ")} label="Listen first" /></div> : null}
      <div className="mt-4 space-y-2">
        <VoiceInput
          label="Say it in English"
          lang="en-US"
          addLabel="Check it"
          onAppend={(t) => {
            const text = said.trim() ? `${said.trimEnd()} ${t}` : t;
            setSaid(text);
            check(text);
          }}
        />
        <TextArea
          label="What you said (you can also type)"
          value={said}
          onChange={(e) => {
            setSaid(e.target.value);
            setResult(null);
          }}
          maxLength={PRACTICE_LIMITS.attempt}
          minHeight={88}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => check()} disabled={!said.trim()} loading={checking} loadingLabel="Checking…">Check</Button>
          <Button variant="text" onClick={onStuck}>Stuck on a word?</Button>
          <p className="text-[14px] text-muted">{best ? `Your best on this step: ${best}%. ` : ""}{pass}% finishes this step.</p>
        </div>
      </div>
      {result ? (
        <div className={`mt-3 rounded-sm border p-3 ${passed ? "border-success/40 bg-success-soft" : "border-border bg-surface-2"}`} role="status" data-testid="practice-result">
          <p className="text-[17px] font-semibold">
            {passed ? `Well done: ${result.used.length} of ${total} key phrases.` : `${result.used.length} of ${total} key phrases. You're getting there.`}
          </p>
          <p className="mt-0.5 text-[14px] text-muted">
            You said {result.words} {result.words === 1 ? "word" : "words"} in English.
            {recall && !passed ? " Your own words count too: the key phrases are just one good way to say it." : ""}
            {!passed ? " The mic can mishear: fix the text above and press Check." : ""}
          </p>
          {result.used.length ? (
            <p className="mt-1 text-[15px]">
              <span className="font-semibold">You used:</span> {result.used.join(" · ")}
            </p>
          ) : null}
          {result.missed.length ? (
            <div className="mt-1 text-[15px]">
              <span className="font-semibold">Phrases to try next time:</span>
              <ul className="mt-1 space-y-0.5">
                {result.missed.map((en) => {
                  const p = practice.phrases.find((x) => x.en === en);
                  return (
                    <li key={en} className="break-anywhere">
                      {step === "blanks" ? p?.help : en}
                      {step === "blanks" ? <span className="text-muted"> → {en}</span> : p?.help ? <span className="text-muted"> ({p.help})</span> : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
          {passed && !next ? (
            <div className="mt-2 rounded-sm bg-surface p-3" data-testid="practice-finished">
              <p className="font-semibold">You told this story in English.</p>
              <p className="mt-0.5 text-[15px]">Tell it again tomorrow to make it stick, or review your saved phrases.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Link href="/stories/phrases" className="inline-flex min-h-[44px] items-center rounded-md border border-border bg-surface px-4 font-semibold no-underline hover:bg-surface-2">Review my phrases</Link>
                <Link href={`/stories/${encodeURIComponent(storyId)}`} className="inline-flex min-h-[44px] items-center px-2 font-semibold">Back to the story</Link>
              </div>
            </div>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => { setSaid(""); setResult(null); }}>Try again</Button>
            {passed && next ? <Button onClick={() => changeStep(next, { focus: true })}>Next: {STEP_COPY[next].label}</Button> : null}
          </div>
        </div>
      ) : null}
      {error ? <ErrorAlert error={error} context="save" onRetry={() => check()} onDismiss={() => setError(null)} compact className="mt-2" /> : null}
    </Section>
  );
}

function HowDoISay({ helpLang, canAi, noAi, onSavedPhrase, isSaved }) {
  const [text, setText] = useState("");
  const [options, setOptions] = useState(null);
  const [asked, setAsked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function ask(e) {
    e?.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api("/api/stories/say", { method: "POST", body: { text, helpLang }, timeoutMs: 40_000, redirectOn401: false });
      setOptions(r.options);
      setAsked(text.trim());
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section title="How do I say…?" testId="practice-say" id="how-do-i-say">
      <p className="mt-1 text-[15px] text-muted">Stuck on a word? Type it in {shortName(helpLang)} and get natural English for an interview.</p>
      {canAi ? (
        <form onSubmit={ask} className="mt-3 flex flex-wrap items-end gap-2">
          <TextField id={SAY_INPUT_ID} label="Word or phrase" hideLabel placeholder={HELP_LANGUAGES[helpLang]?.example ?? ""} value={text} onChange={(e) => setText(e.target.value)} maxLength={PRACTICE_LIMITS.say} className="min-w-[220px] flex-1" />
          <Button type="submit" loading={busy} loadingLabel="Asking…" disabled={!text.trim()}>Ask</Button>
        </form>
      ) : (
        noAi
      )}
      {error ? <ErrorAlert error={error} onRetry={ask} onDismiss={() => setError(null)} compact className="mt-2" /> : null}
      {options ? (
        <ul className="mt-3 space-y-2">
          {options.map((o, i) => (
            <PhraseRow key={`${i}:${o.en}`} phrase={{ en: o.en, help: asked, note: o.when }} saved={isSaved(o.en)} onSaved={onSavedPhrase} />
          ))}
        </ul>
      ) : null}
    </Section>
  );
}

/** @param {{id:string}} props the story id */
export default function EnglishPractice({ id }) {
  const path = `/api/stories/${encodeURIComponent(id)}/practice`;
  const { status, data, error, refresh, setData } = useApi(path);
  const [stale, setStale] = useState(null); // {generation, text}: a check refused because the version changed
  const { aiUsage, user } = useUser();
  const { toast } = useToast();
  const [storedLang, setStoredLang] = useStoredState(HELP_LANG_STORAGE, DEFAULT_HELP_LANG);
  const helpLang = isHelpLang(storedLang) ? storedLang : DEFAULT_HELP_LANG;
  const [source, setSource] = useState(null);
  const [speakIn, setSpeakIn] = useState("help");
  const [busySince, setBusySince] = useState(null);
  const [now, setNow] = useState(0);
  const [makeError, setMakeError] = useState(null);
  const [fieldError, setFieldError] = useState("");
  const [showHelp, setShowHelp] = useState(true);
  const [editing, setEditing] = useState(false);
  const [confirmRemake, setConfirmRemake] = useState(false);
  const [saved, setSaved] = useState(() => new Set());
  const sourceRef = useRef(null);
  const notConfigured = aiUsage?.configured === false;
  const canAi = !(aiUsage && (Number(aiUsage.budgetCents) === 0 || notConfigured));
  const isAdmin = Boolean(user?.isAdmin);

  const practice = data?.practice ?? null;
  const story = data?.story ?? null;
  useEffect(() => {
    if (source === null && story) queueMicrotask(() => setSource(practice?.source ?? story.originalText ?? ""));
  }, [story, practice, source]);
  useEffect(() => {
    if (!busySince) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [busySince]);

  // Saved = saved on the server (loaded with the version) or saved on this page since.
  const serverSaved = new Set(practice?.savedKeys ?? []);
  const isSaved = (en) => saved.has(phraseKey(en)) || serverSaved.has(phraseKey(en));
  const markSaved = (en) => setSaved((s) => new Set(s).add(phraseKey(en)));

  const progressMade = practice ? Object.values(practice.progress ?? {}).some((p) => p.tries > 0) : false;

  async function make() {
    if (!source?.trim()) {
      setFieldError("Write or say your story first.");
      sourceRef.current?.focus();
      return;
    }
    if (practice && progressMade && !confirmRemake) {
      setConfirmRemake(true);
      return;
    }
    setConfirmRemake(false);
    setBusySince(Date.now());
    setNow(Date.now());
    setMakeError(null);
    try {
      const r = await api(path, { method: "POST", body: { source, helpLang }, timeoutMs: 80_000, redirectOn401: false });
      setData((d) => ({ ...d, practice: r.practice }));
      setEditing(false);
      toast({ message: "Your English version is ready." });
      requestAnimationFrame(() => document.getElementById("practice-ladder")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch (err) {
      if (err.field === "source") {
        setFieldError(err.message);
        sourceRef.current?.focus();
      } else setMakeError(err);
    } finally {
      setBusySince(null);
    }
  }

  const goToSay = () => {
    const box = document.getElementById("how-do-i-say");
    box?.scrollIntoView({ behavior: "smooth", block: "start" });
    document.getElementById(SAY_INPUT_ID)?.focus({ preventScroll: true });
  };

  if (status === "error" && !data) {
    if (error?.code === "not_found") return <FullPageError title="This story doesn't exist or was deleted." primary={{ label: "Back to stories", href: "/stories" }} />;
    return (
      <div className="max-w-[720px]">
        <BackLink id={id} />
        <ErrorState title="We couldn't load your practice." error={error} onRetry={refresh} />
      </div>
    );
  }
  if (!story || source === null) {
    return (
      <div className="max-w-[720px]" aria-busy="true">
        <BackLink id={id} />
        <Skeleton lines={8} height={22} label="Loading your practice" />
      </div>
    );
  }

  const busy = busySince !== null;
  const slow = busy && now - busySince > SLOW_AFTER_MS;
  const versionLang = shortName(practice?.helpLang ?? helpLang);
  const noAi = <NoAiNote notConfigured={notConfigured} isAdmin={isAdmin} hasVersion={Boolean(practice)} testId="practice-unavailable" />;
  const showSource = !practice || editing;

  const sourceSection = showSource ? (
    <Section title="Say it your way" testId="practice-source">
      <p className="mt-1 text-[15px] text-muted">Write or speak in {shortName(helpLang)}, in English, or both. Don&apos;t worry about the words: the coach turns it into simple English you can say. It never adds facts.</p>
      <SelectField label="Your language" options={LANG_OPTIONS} value={helpLang} onChange={(e) => setStoredLang(e.target.value)} className="mt-3 sm:max-w-[320px]" />
      <TextArea
        ref={sourceRef}
        className="mt-3"
        label="Your story, your way"
        value={source}
        onChange={(e) => {
          setSource(e.target.value);
          setFieldError("");
        }}
        maxLength={PRACTICE_LIMITS.source}
        minHeight={140}
        error={fieldError || undefined}
        helper={story.questionText ? `Question: ${story.questionText}` : undefined}
      />
      <div className="mt-2 space-y-2">
        <Segmented
          options={[{ value: "help", label: `Speak ${shortName(helpLang)}` }, { value: "en", label: "Speak English" }]}
          value={speakIn}
          onChange={setSpeakIn}
          ariaLabel="Language to speak in"
          size="sm"
        />
        <VoiceInput
          key={speakIn + helpLang}
          label={speakIn === "en" ? "Speak in English" : `Speak in ${shortName(helpLang)}`}
          lang={speakIn === "en" ? "en-US" : HELP_LANGUAGES[helpLang].speech}
          showPrivacy
          onAppend={(t) => {
            setSource((x) => (x.trim() ? `${x.trimEnd()}\n${t}` : t));
            setFieldError("");
          }}
        />
      </div>
      {canAi ? (
        <>
          {confirmRemake ? (
            <Alert
              tone="warning"
              compact
              className="mt-3"
              action={{ label: "Make a new version", onClick: make }}
              secondaryAction={{ label: "Keep this one", onClick: () => setConfirmRemake(false) }}
            >
              A new version replaces the English below and starts the practice steps again. Your saved phrases stay.
            </Alert>
          ) : (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button onClick={make} loading={busy} loadingLabel="Making your English version…">{practice ? "Make it again" : "Make my English version"}</Button>
              {practice && !busy ? <Button variant="text" onClick={() => setEditing(false)}>Cancel</Button> : null}
              {busy ? <p className="text-[14px] text-muted" role="status">{slow ? "Still working. Longer stories take up to a minute." : "This takes up to a minute."}</p> : null}
            </div>
          )}
        </>
      ) : (
        noAi
      )}
      {makeError ? <ErrorAlert error={makeError} onRetry={make} onDismiss={() => setMakeError(null)} className="mt-3" /> : null}
    </Section>
  ) : (
    <section className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-4 py-2" data-testid="practice-source-summary">
      <p className="min-w-0 text-[15px] text-muted">Your English version is made from your own words.</p>
      <Button variant="text" onClick={() => setEditing(true)}>Edit your words</Button>
    </section>
  );

  return (
    <div className="max-w-[720px] space-y-4">
      <div>
        <BackLink id={id} />
        <h1 className="text-[28px] font-semibold leading-tight">Practice in English</h1>
        <p className="mt-1 text-muted break-anywhere">{story.title}</p>
      </div>

      {sourceSection}

      {practice ? (
        <>
          {practice.phrases.length ? (
            <Ladder
              key={practice.generation}
              storyId={id}
              carried={stale?.generation === practice.generation ? undefined : stale?.text}
              onStale={(text) => {
                setStale({ generation: practice.generation, text });
                refresh();
              }}
              practice={practice}
              question={story.questionText}
              onStuck={goToSay}
              onProgress={(progress, generation) =>
                // A late answer for an older version (remade meanwhile) must not land on the new one.
                setData((d) => (d.practice?.generation === generation ? { ...d, practice: { ...d.practice, progress } } : d))
              }
            />
          ) : (
            <div data-testid="practice-no-phrases">
              <Alert tone="info" compact>
                This version has no key phrases, so there&apos;s nothing to check yet. Choose Edit your words, then Make it again.
              </Alert>
            </div>
          )}

          <HowDoISay helpLang={helpLang} canAi={canAi} noAi={noAi} isSaved={isSaved} onSavedPhrase={markSaved} />

          <Section title="Your English version" testId="practice-english" id="english-version">
            {practice.newClaims.length ? (
              <Alert tone="warning" compact className="mt-2">
                Check: {practice.newClaims.map((c) => `‘${c}’`).join(", ")} {practice.newClaims.length === 1 ? "isn't" : "aren't"} in your words. Only say it if it&apos;s true. Numbers you wrote in {versionLang} may show here too.
              </Alert>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <ListenButton text={practice.sentences.map((s) => s.en).join(" ")} label="Listen to all" />
              <Button variant="secondary" onClick={() => setShowHelp((v) => !v)} aria-pressed={showHelp}>
                {showHelp ? `Hide ${versionLang}` : `Show ${versionLang}`}
              </Button>
            </div>
            <ol className="mt-3 space-y-3">
              {practice.sentences.map((s, i) => (
                <li key={i} className="flex items-start justify-between gap-2 border-b border-border pb-2 last:border-0">
                  <div className="min-w-0">
                    <p className="text-[17px] leading-relaxed break-anywhere">{s.en}</p>
                    {showHelp && s.help ? <p className="mt-0.5 text-[15px] text-muted break-anywhere">{s.help}</p> : null}
                  </div>
                  <ListenButton text={s.en} compact />
                </li>
              ))}
            </ol>
            {practice.phrases.length ? (
              <>
                <h3 className="mt-5 text-[16px] font-semibold">Key phrases</h3>
                <p className="text-[14px] text-muted">Save the ones you want to remember. Review them in <Link href="/stories/phrases">My phrases</Link>.</p>
                <ul className="mt-2 space-y-2">
                  {practice.phrases.map((p) => <PhraseRow key={p.en} phrase={p} storyId={id} saved={isSaved(p.en)} onSaved={markSaved} />)}
                </ul>
              </>
            ) : null}
            {practice.tips.length ? (
              <div className="mt-4 rounded-sm bg-surface-2 p-3">
                <h3 className="text-[15px] font-semibold">Tips for saying it</h3>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[15px]">
                  {practice.tips.map((t, i) => <li key={i} className="break-anywhere">{t}</li>)}
                </ul>
              </div>
            ) : null}
          </Section>
        </>
      ) : (
        <HowDoISay helpLang={helpLang} canAi={canAi} noAi={noAi} isSaved={isSaved} onSavedPhrase={markSaved} />
      )}
    </div>
  );
}
