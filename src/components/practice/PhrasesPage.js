"use client";
/**
 * /stories/phrases, "My phrases" (English practice, owner request 2026-12-15). Review: the meaning in the
 * user's language → they say the English (the mic checks it, no AI) or think it → [Show the English] →
 * Again / Hard / Good / Easy (SM-2, src/lib/practice/srs.js). "Practice 10 more" reviews cards that aren't due
 * without changing their schedule. Below the review, every saved phrase with Listen and Delete.
 */
import { useEffect, useState } from "react";
import { api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import { canSpeakAloud, speakAloud } from "#lib/client/speech.js";
import { REVIEW_QUALITY, phraseUsed } from "#lib/practice/shared.js";
import Button, { IconButton } from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import StoriesTabs from "@/components/stories/StoriesTabs.js";
import VoiceInput from "@/components/stories/VoiceInput.js";

/** Can the browser read text aloud? Checked after mount, so the server and first client render agree. */
function useCanSpeak() {
  const [can, setCan] = useState(false);
  useEffect(() => {
    queueMicrotask(() => setCan(canSpeakAloud()));
  }, []);
  return can;
}

/** Fisher–Yates shuffle (a copy). */
function shuffled(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const RATINGS = [
  { key: "again", label: "Again", hint: "Didn't know" },
  { key: "hard", label: "Hard" },
  { key: "good", label: "Good" },
  { key: "easy", label: "Easy" },
];

/**
 * One card under review. Keyed by the card's id, so a new card always starts hidden, with no "You said".
 * @param {{card:object, extra:boolean, canSpeak:boolean, onNext:() => void}} props
 */
function ReviewCard({ card, extra, canSpeak, onNext }) {
  const [shown, setShown] = useState(false);
  const [said, setSaid] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function rate(key) {
    if (extra) return onNext();
    setBusy(true);
    setError(null);
    try {
      await api(`/api/stories/phrases/${encodeURIComponent(card.id)}/review`, { method: "POST", body: { quality: REVIEW_QUALITY[key] }, redirectOn401: false });
      onNext();
    } catch (err) {
      // Deleted meanwhile (in another tab): skip it rather than getting stuck on it.
      if (err.code === "not_found") onNext();
      else setError({ err, key });
    } finally {
      setBusy(false);
    }
  }

  const heardIt = said !== null && phraseUsed(card.en, said);
  return (
    <>
      <p className="mt-3 text-[22px] font-semibold break-anywhere">{card.help}</p>
      {!shown ? (
        <div className="mt-3">
          <VoiceInput
            label="Say it"
            lang="en-US"
            addLabel="Check"
            onAppend={(t) => {
              setSaid(t);
              setShown(true);
            }}
          />
        </div>
      ) : null}
      {shown ? (
        <div className="mt-3 rounded-sm bg-surface-2 p-3">
          {said !== null ? (
            <div className={`mb-2 text-[15px] font-semibold ${heardIt ? "text-success" : ""}`} role="status" data-testid="phrase-said">
              {heardIt ? "You said it." : "Not quite. Compare with the English below."}
              <span className="block font-normal text-muted break-anywhere">You said: {said}</span>
              {!heardIt ? (
                <Button
                  variant="text"
                  onClick={() => {
                    setSaid(null);
                    setShown(false);
                  }}
                >
                  Say it again
                </Button>
              ) : null}
            </div>
          ) : null}
          <p className="text-[20px] font-semibold text-accent break-anywhere">{card.en}</p>
          {card.note ? <p className="mt-1 text-[15px] text-muted break-anywhere">{card.note}</p> : null}
          {canSpeak ? (
            <Button variant="text" onClick={() => speakAloud(card.en, { rate: 0.85 })}>Listen</Button>
          ) : null}
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        {shown ? (
          RATINGS.map((r) => (
            <Button key={r.key} variant={r.key === "good" ? "primary" : "secondary"} onClick={() => rate(r.key)} disabled={busy} aria-label={r.hint ? `${r.label}: ${r.hint}` : r.label}>
              {r.label}
            </Button>
          ))
        ) : (
          <Button variant="secondary" onClick={() => setShown(true)}>Show the English</Button>
        )}
      </div>
      {error ? <ErrorAlert error={error.err} context="save" onRetry={() => rate(error.key)} onDismiss={() => setError(null)} compact className="mt-2" /> : null}
    </>
  );
}

/**
 * The review queue is fixed when it starts; phrases deleted meanwhile (`removed`, ids) are skipped by id, so
 * deleting one in the list never skips another card or shows the next card's English.
 * @param {{queue:object[], removed:Set<string>, extra:boolean, canSpeak:boolean, onMore:() => void}} props `extra`:
 *   the cards weren't due, so ratings only move on (no SM-2 update)
 */
function Review({ queue, removed, extra, canSpeak, onMore }) {
  const [doneIds, setDoneIds] = useState(() => new Set());
  const live = queue.filter((c) => !removed.has(c.id));
  const card = live.find((c) => !doneIds.has(c.id));

  if (!card) {
    const reviewed = live.length;
    return (
      <div className="rounded-md border border-success/40 bg-success-soft p-4" role="status" data-testid="phrases-done">
        <p className="text-[17px] font-semibold">Done for now. {reviewed} {reviewed === 1 ? "phrase" : "phrases"} reviewed.</p>
        <p className="mt-1 text-[15px]">{extra ? "Extra practice doesn't change when they come back." : "They come back when it's time to review them again."}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={onMore}>Practice 10 more</Button>
          <Button variant="text" href="/stories">Back to my stories</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-md border border-border bg-surface p-4" data-testid="phrase-review">
      <p className="text-[14px] text-muted">Phrase {live.indexOf(card) + 1} of {live.length}{extra ? " (extra practice)" : ""}. Say it in English, then check.</p>
      <ReviewCard key={card.id} card={card} extra={extra} canSpeak={canSpeak} onNext={() => setDoneIds((d) => new Set(d).add(card.id))} />
    </div>
  );
}

function PhraseItem({ phrase, onDeleted, canSpeak }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/stories/phrases/${encodeURIComponent(phrase.id)}`, { method: "DELETE", redirectOn401: false });
      onDeleted(phrase.id);
    } catch (err) {
      if (err.code === "not_found") onDeleted(phrase.id);
      else setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="border-b border-border py-2 last:border-0">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold break-anywhere">{phrase.en}</p>
          <p className="text-[15px] text-muted break-anywhere">{phrase.help}</p>
        </div>
        <div className="flex items-center">
          {canSpeak ? <IconButton icon="play" label={`Listen: ${phrase.en}`} onClick={() => speakAloud(phrase.en, { rate: 0.85 })} size={18} /> : null}
          <IconButton icon="trash" label={`Delete ${phrase.en}`} onClick={remove} disabled={busy} size={18} />
        </div>
      </div>
      {error ? <ErrorAlert error={error} onRetry={remove} onDismiss={() => setError(null)} compact className="mt-1" /> : null}
    </li>
  );
}

export default function PhrasesPage() {
  const { status, data, error, refresh, setData } = useApi("/api/stories/phrases");
  const canSpeak = useCanSpeak();
  // The review queue is fixed when it starts, so rating a card doesn't reshuffle it.
  const [review, setReview] = useState(null); // {queue, extra, key}
  const [removed, setRemoved] = useState(() => new Set()); // ids deleted on this page

  useEffect(() => {
    if (data && review === null) queueMicrotask(() => setReview({ queue: data.due, extra: false, key: 0 }));
  }, [data, review]);
  // Leaving the page stops anything still being read aloud.
  useEffect(() => () => {
    if (canSpeakAloud()) window.speechSynthesis.cancel();
  }, []);

  const practiceMore = () => {
    setReview((r) => ({ queue: shuffled(data?.phrases ?? []).slice(0, 10), extra: true, key: (r?.key ?? 0) + 1 }));
  };
  const onDeleted = (pid) => {
    setData((d) => ({ ...d, phrases: d.phrases.filter((x) => x.id !== pid), due: d.due.filter((x) => x.id !== pid), total: d.total - 1 }));
    setRemoved((r) => new Set(r).add(pid));
  };

  return (
    <div className="max-w-[720px]">
      <PageHeader title="Your work stories" subtitle="Write down moments while you remember them. Shape them for interviews later." />
      <StoriesTabs active="/stories/phrases" />
      <h2 className="text-[20px] font-semibold">My phrases</h2>
      <p className="mt-1 text-[15px] text-muted">English phrases you saved while practicing your stories. See the meaning, say the English, then check yourself.</p>
      <div className="mt-4 space-y-4">
        {status === "error" && !data ? <ErrorState title="We couldn't load your phrases." error={error} onRetry={refresh} /> : null}
        {!data && status !== "error" ? <Skeleton lines={5} height={22} label="Loading your phrases" /> : null}
        {data && data.total === 0 ? (
          <EmptyState
            icon="star"
            title="No phrases yet"
            body="Open a story, choose Practice in English, and save the key phrases you want to remember."
            action={{ label: "Go to my stories", href: "/stories" }}
          />
        ) : null}
        {data && data.total > 0 && review ? (
          review.queue.length ? (
            <Review key={review.key} queue={review.queue} removed={removed} extra={review.extra} canSpeak={canSpeak} onMore={practiceMore} />
          ) : (
            <div className="rounded-md border border-border bg-surface-2 p-4" role="status">
              <p className="font-semibold">Nothing to review right now.</p>
              <p className="mt-0.5 text-[15px]">Extra practice doesn&apos;t change when phrases come back.</p>
              <Button variant="secondary" className="mt-2" onClick={practiceMore}>
                Practice 10 anyway
              </Button>
            </div>
          )
        ) : null}
        {data && data.total > 0 ? (
          <section className="rounded-md border border-border bg-surface p-4">
            <h3 className="text-[16px] font-semibold">All saved phrases ({data.total})</h3>
            <ul className="mt-1">
              {data.phrases.map((p) => (
                <PhraseItem key={p.id} phrase={p} canSpeak={canSpeak} onDeleted={onDeleted} />
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
