"use client";
/**
 * /mall/[key], one Skill Mall card (owner request 2026-12-16, TEAM-BRIEF "SKILL MALL v1"): what the theme means,
 * what interviewers listen for, your stories for it, an AI sample answer made from your own stories, the questions
 * you may hear, phrases and words (English only; save them to My phrases), grammar,
 * and a recorder: pick a question, say or type your story, then [Save and get coaching] opens it in the simple
 * view with the coach checking it against this card.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import { canSpeakAloud, speakAloud } from "#lib/client/speech.js";
import { CARD_LEVEL_LABEL, SKILL_CARD_BY_KEY } from "#lib/catalog/skill-cards.js";
import { QUESTION_KIND_LABEL } from "#lib/catalog/stories.js";
import { phraseKey } from "#lib/practice/shared.js";
import { STORY_LIMITS } from "#lib/stories/validate.js";
import Alert from "@/components/ui/Alert.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { SelectField, TextArea } from "@/components/ui/Field.js";
import Icon from "@/components/ui/icons.js";
import { Badge, ErrorState, FullPageError, Skeleton } from "@/components/ui/Misc.js";
import { useUser } from "@/components/app/UserContext.js";
import VoiceInput from "@/components/stories/VoiceInput.js";
import CardArt from "./CardArt.js";
import { CartButton, LevelDots } from "./MallPage.js";

const RECORD_ID = "record-story";

/**
 * The prompt My phrases shows for a card phrase: the phrase with its longest word blanked, so the review asks you
 * to recall it in English ("I took ___ of…").
 * @param {string} en
 * @param {string} label the card's name
 */
export function phraseCloze(en, label) {
  const words = en.match(/[A-Za-z][A-Za-z'-]*/g) ?? [];
  const longest = words.reduce((a, b) => (b.length > a.length ? b : a), "");
  const cloze = longest.length >= 4 ? en.replace(new RegExp(`\\b${longest}\\b`), "___") : en;
  return `${label}: ${cloze}`;
}

export function useCanSpeak() {
  const [can, setCan] = useState(false);
  useEffect(() => {
    queueMicrotask(() => setCan(canSpeakAloud()));
  }, []);
  return can;
}

function Section({ title, children, testId, id }) {
  return (
    <section id={id} className="scroll-mt-4 rounded-md border border-border bg-surface p-4" data-testid={testId}>
      <h2 className="text-[18px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Listen and Save for one phrase or word; saving puts it in My phrases with its meaning. */
export function PhraseRow({ en, sub, help, note, saved, onSaved, canSpeak }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api("/api/stories/phrases", { method: "POST", body: { en, help, ...(note ? { note } : {}) }, redirectOn401: false });
      onSaved(en);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="border-b border-border py-2 last:border-0" data-testid="card-phrase">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-semibold break-anywhere">{en}</p>
          {sub ? <p className="text-[15px] text-muted break-anywhere">{sub}</p> : null}
        </div>
        <div className="flex items-center gap-1">
          {canSpeak ? (
            <Button variant="text" icon="play" onClick={() => speakAloud(en, { rate: 0.85 })} aria-label={`Listen: ${en}`}>
              Listen
            </Button>
          ) : null}
          {saved ? (
            <span className="inline-flex min-h-[44px] items-center gap-1 px-2 text-[14px] font-semibold text-success">
              <Icon name="check" size={16} /> Saved
            </span>
          ) : (
            <Button variant="secondary" onClick={save} loading={busy} loadingLabel="Saving…" aria-label={`Save ${en} to My phrases`}>
              Save
            </Button>
          )}
        </div>
      </div>
      {error ? <ErrorAlert error={error} context="save" onRetry={save} onDismiss={() => setError(null)} compact className="mt-1" /> : null}
    </li>
  );
}

/** The AI sample answer, made from the user's stories; blanks (___) stand out so they get filled. */
function Sample({ cardKey, sample, totalStories, canAi, noAiNote, onSample, onUse }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function make() {
    setBusy(true);
    setError(null);
    try {
      const res = await api(`/api/mall/cards/${encodeURIComponent(cardKey)}/sample`, { method: "POST", timeoutMs: 70_000, redirectOn401: false });
      onSample(res.sample);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  const parts = sample ? sample.text.split(/(___)/) : [];
  return (
    <Section title={sample?.generic || (!sample && totalStories === 0) ? "Example answer" : "Sample answer from your stories"} testId="card-sample">
      <p className="mt-1 text-[15px] text-muted">
        {totalStories
          ? "The coach finds the moment in your own stories that shows this skill, and writes a sample answer. It never adds facts: a blank (___) is a detail only you know."
          : "You have no stories yet, so the coach writes an example answer with blanks for you to fill in with your own experience."}
      </p>
      {sample ? (
        <div className="mt-3 space-y-2">
          <p className="text-[15px] font-semibold break-anywhere">{sample.angle}</p>
          <p className="text-[14px] text-muted break-anywhere">Question: {sample.question}</p>
          <p className="pre-line rounded-sm bg-surface-2 p-3 leading-relaxed break-anywhere" data-testid="card-sample-text">
            {parts.map((p, i) => (p === "___" ? <mark key={i} className="rounded-sm bg-warning-soft px-1 text-text">___</mark> : <span key={i}>{p}</span>))}
          </p>
          {sample.basedOn.length ? (
            <p className="text-[14px]">
              <span className="text-muted">Based on: </span>
              {sample.basedOn.map((s, i) => (
                <span key={s.id}>
                  {i ? ", " : ""}
                  <Link href={`/stories/${encodeURIComponent(s.id)}`}>{s.title}</Link>
                </span>
              ))}
            </p>
          ) : null}
          {sample.followUps.length ? (
            <div className="text-[15px]">
              <p className="font-semibold">To make it yours, answer:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {sample.followUps.map((q) => (
                  <li key={q} className="break-anywhere">{q}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button onClick={() => onUse(sample)}>Start my story from this</Button>
            {canAi ? (
              <Button variant="secondary" onClick={make} loading={busy} loadingLabel="Writing a sample…">
                New sample
              </Button>
            ) : null}
          </div>
        </div>
      ) : canAi ? (
        <Button className="mt-3" onClick={make} loading={busy} loadingLabel="Writing a sample…">
          {totalStories ? "Make a sample from my stories" : "Show an example answer"}
        </Button>
      ) : (
        noAiNote
      )}
      {busy ? (
        <p className="mt-2 flex items-center gap-2 text-[15px]" role="status">
          <span className="spinner text-accent" aria-hidden="true" /> Reading your stories… usually under 30 seconds.
        </p>
      ) : null}
      {error ? <ErrorAlert error={error} onRetry={make} onDismiss={() => setError(null)} className="mt-3" /> : null}
    </Section>
  );
}

/** Pick a question, say or type the story, then save it under this card and open it with the coach. */
function Recorder({ card, question, setQuestion, text, setText, canAi, textRef }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [fieldError, setFieldError] = useState("");
  const blanks = text.includes("___");
  async function save() {
    if (!text.trim()) {
      setFieldError("Write or speak a few words first.");
      textRef.current?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await api("/api/stories", {
        method: "POST",
        body: { originalText: text, questionText: question, tags: [card.key], questionKinds: [card.kind] },
        redirectOn401: false,
      });
      const id = encodeURIComponent(res.story.id);
      router.push(canAi ? `/stories/${id}?rephrase=1&card=${card.key}` : `/stories/${id}?card=${card.key}`);
    } catch (err) {
      if (err.field === "originalText") setFieldError(err.message || "Check your story and try again.");
      else setError(err);
      setSaving(false);
    }
  }
  return (
    <Section title="Add your story to this card" testId="card-recorder" id={RECORD_ID}>
      <p className="mt-1 text-[15px] text-muted">Rough notes are fine. The coach will help you say it well, and check that it fits this card.</p>
      <div className="mt-3 space-y-3">
        <SelectField label="Question" options={[...new Set([question, ...card.questions])].filter(Boolean).map((q) => ({ value: q, label: q }))} value={question} onChange={(e) => setQuestion(e.target.value)} />
        <TextArea
          ref={textRef}
          label="Your story (your own words)"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (fieldError) setFieldError("");
          }}
          maxLength={STORY_LIMITS.text}
          minHeight={140}
          error={fieldError || undefined}
        />
        <VoiceInput label="Speak your story" showPrivacy onAppend={(t) => setText((x) => (x.trim() ? `${x.trimEnd()}\n${t}` : t))} onTypeInstead={() => textRef.current?.focus()} />
        {blanks ? (
          <Alert tone="warning" compact>
            Fill in each ___ with your own detail, or delete it, before you save.
          </Alert>
        ) : null}
        {error ? <ErrorAlert error={error} context="save" onRetry={save} onDismiss={() => setError(null)} compact /> : null}
        <Button onClick={save} loading={saving} loadingLabel="Saving…" disabled={blanks}>
          {canAi ? "Save and get coaching" : "Save my story"}
        </Button>
      </div>
    </Section>
  );
}

/** @param {{cardKey:string, initialQuestion?:string|null}} props `initialQuestion` (from a sample story) preselects the question */
export default function CardPage({ cardKey, initialQuestion = null }) {
  const card = SKILL_CARD_BY_KEY[cardKey];
  const { status, data, error, refresh, setData } = useApi(card ? `/api/mall/cards/${encodeURIComponent(cardKey)}` : null);
  const phrases = useApi(card ? "/api/stories/phrases" : null);
  const { aiUsage, user } = useUser();
  const canSpeak = useCanSpeak();
  const [question, setQuestion] = useState(initialQuestion || (card?.questions[0] ?? ""));
  const [text, setText] = useState("");
  const [savedNow, setSavedNow] = useState(() => new Set());
  const textRef = useRef(null);

  if (!card) return <FullPageError title="This card doesn't exist." primary={{ label: "Back to the Skill Mall", href: "/mall" }} />;

  const notConfigured = aiUsage?.configured === false;
  const canAi = Boolean(aiUsage) && Number(aiUsage.budgetCents) > 0 && !notConfigured;
  const noAiNote = (
    <p className="mt-2 text-[15px] text-muted" data-testid="card-no-ai">
      {notConfigured
        ? user?.isAdmin
          ? "AI isn't set up on this server yet. Add ANTHROPIC_API_KEY to both Railway services, then redeploy."
          : "AI isn't set up on this server yet. The administrator needs to add the Anthropic API key."
        : user?.isAdmin
          ? "Your AI budget is $0 a day. Open Admin → Users and set your budget."
          : "AI help isn't available on your account today. Everything else on this card still works."}
    </p>
  );
  const savedKeys = new Set([...(phrases.data?.phrases ?? []).map((p) => phraseKey(p.en)), ...[...savedNow].map(phraseKey)]);
  const markSaved = (en) => setSavedNow((s) => new Set(s).add(en));
  const goRecord = (q, startText) => {
    if (q) setQuestion(q);
    if (startText !== undefined) setText(startText);
    queueMicrotask(() => {
      document.getElementById(RECORD_ID)?.scrollIntoView?.({ block: "start", behavior: "smooth" });
      textRef.current?.focus({ preventScroll: true });
    });
  };

  return (
    <div className="max-w-[760px]">
      <Link href="/mall" className="mb-3 inline-flex min-h-[44px] items-center gap-1 font-semibold no-underline">
        <Icon name="chevronLeft" size={20} />
        Skill Mall
      </Link>

      <div className="overflow-hidden rounded-md border border-border bg-surface">
        <CardArt art={card.art} tone={card.tone} className="h-36 sm:h-44" />
        <div className="p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[28px] font-semibold leading-tight">{card.label}</h1>
            <Badge tone="neutral">{QUESTION_KIND_LABEL[card.kind]}</Badge>
          </div>
          <p className="mt-2 text-[16px]">{card.means}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {data ? <CartButton cardKey={card.key} inCart={data.inCart} onCart={(cart) => setData((d) => ({ ...d, inCart: cart.includes(card.key) }))} /> : null}
            {data ? <LevelDots level={data.level} stories={data.stories.length} /> : null}
          </div>
        </div>
      </div>

      <div className="mt-4 space-y-4">
        <Section title="What interviewers listen for" testId="card-look-for">
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px]">
            {card.lookFor.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Section>

        <Section title="Your stories for this card" testId="card-stories">
          {status === "error" && !data ? <ErrorState title="We couldn't load your stories for this card." error={error} onRetry={refresh} /> : null}
          {!data && status !== "error" ? <Skeleton lines={2} height={20} label="Loading your stories" /> : null}
          {data ? (
            data.stories.length ? (
              <ul className="mt-2 space-y-1">
                {data.stories.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 last:border-0">
                    <Link href={`/stories/${encodeURIComponent(s.id)}?card=${card.key}`} className="min-w-0 font-semibold break-anywhere">
                      {s.title}
                    </Link>
                    <span className="text-[14px] text-muted">{CARD_LEVEL_LABEL[s.level]}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-[15px] text-muted">No stories for this card yet.</p>
            )
          ) : null}
          <Button variant="secondary" className="mt-3" onClick={() => goRecord()}>
            Add a story to this card
          </Button>
        </Section>

        {data ? (
          <Sample
            cardKey={card.key}
            sample={data.sample}
            totalStories={data.totalStories}
            canAi={canAi}
            noAiNote={noAiNote}
            onSample={(sample) => setData((d) => ({ ...d, sample }))}
            onUse={(s) => goRecord(card.questions.includes(s.question) ? s.question : undefined, s.text)}
          />
        ) : null}

        <Section title="Questions you may hear" testId="card-questions">
          <ul className="mt-2 space-y-2">
            {card.questions.map((q) => (
              <li key={q} className="flex flex-wrap items-center justify-between gap-2 rounded-sm bg-surface-2 p-3">
                <span className="min-w-0 flex-1 text-[15px] font-semibold break-anywhere">{q}</span>
                <Button variant="text" onClick={() => goRecord(q)} aria-label={`Answer: ${q}`}>
                  Answer this
                </Button>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Phrases you can use" testId="card-phrases">
          <ul className="mt-1">
            {card.phrases.map((ph) => (
              <PhraseRow key={ph.en} en={ph.en} sub={null} help={phraseCloze(ph.en, card.label)} note={`${card.label} phrase`} saved={savedKeys.has(phraseKey(ph.en))} onSaved={markSaved} canSpeak={canSpeak} />
            ))}
          </ul>
        </Section>

        <Section title="Words to know" testId="card-words">
          <ul className="mt-1">
            {card.words.map((wd) => (
              <PhraseRow
                key={wd.en}
                en={wd.en}
                sub={wd.meaning}
                help={`${card.label}: ${wd.meaning}`}
                note={`${card.label} word`}
                saved={savedKeys.has(phraseKey(wd.en))}
                onSaved={markSaved}
                canSpeak={canSpeak}
              />
            ))}
          </ul>
        </Section>

        <Section title="Grammar that helps" testId="card-grammar">
          <ul className="mt-2 space-y-3">
            {card.grammar.map((gr) => (
              <li key={gr.tip}>
                <p className="font-semibold">{gr.tip}</p>
                <p className="mt-0.5 text-[15px] text-muted break-anywhere">Example: {gr.example}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Recorder card={card} question={question} setQuestion={setQuestion} text={text} setText={setText} canAi={canAi} textRef={textRef} />
      </div>
    </div>
  );
}
