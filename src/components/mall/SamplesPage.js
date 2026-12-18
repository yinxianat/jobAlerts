"use client";
/**
 * /mall/samples, the Skill Mall's "Sample stories" tab (owner requests 2026-12-16, TEAM-BRIEF "SKILL MALL: SAMPLE
 * STORIES"). AI-written fictional people like the user (role, skills, level, career goal). Pick a person to read
 * about them, how they practiced for interviews, and their interview stories. Key phrases are highlighted in each
 * story and listed under it with Listen and Save (to My phrases). Each interview story highlights the cards it
 * shows; "Tell my version" opens that card with the same question ready. [More people] asks who you want to meet (job title, level, stack, product, team size, anything else; all optional)
 * and adds 1 or 2 people; [More
 * stories] adds 3 stories to the person shown. They are clearly labelled as made up.
 *
 * Writing takes a minute or two, so each button starts a background job and the page checks back every 3 s; the
 * user can leave and come back. If the worker hasn't started the job after a minute, the page says so.
 */
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ApiError, api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import { SKILL_CARD_BY_KEY } from "#lib/catalog/skill-cards.js";
import { highlightParts } from "#lib/mall/highlight.js";
import { byRating } from "#lib/mall/rank.js";
import { phraseKey } from "#lib/practice/shared.js";
import { useUser } from "@/components/app/UserContext.js";
import Alert from "@/components/ui/Alert.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextArea, TextField } from "@/components/ui/Field.js";
import Icon from "@/components/ui/icons.js";
import { ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import Avatar from "./Avatar.js";
import { PhraseRow, phraseCloze, useCanSpeak } from "./CardPage.js";
import { Segmented } from "@/components/ui/Tabs.js";
import VoiceInput from "@/components/stories/VoiceInput.js";
import MallTabs from "./MallTabs.js";

const GOAL_MAX = 200;
const WORK_MAX = 3000;
/** While a job is running: check every 3 s, for at most 7 minutes (the job itself stops at 5). */
const POLL_MS = 3000;
const POLL_MAX_MS = 7 * 60 * 1000;
const FALLBACK_LIMITS = { people: 12, storiesPerPerson: 15 };

/** Add spoken words to what's typed: a space between, no doubled spaces (voice-to-text, owner request 2026-12-16). */
const joinSpoken = (typed, spoken) => (String(typed ?? "").trim() ? `${String(typed).trimEnd()} ${spoken.trim()}` : spoken.trim());

const firstName = (name) => String(name ?? "").split(" ")[0] || name;

/** A card chip linking to the card. `fresh` marks a card the user hasn't started yet. */
export function CardChip({ cardKey, main = false, fresh = false }) {
  const card = SKILL_CARD_BY_KEY[cardKey];
  if (!card) return null;
  return (
    <Link
      href={`/mall/${card.key}`}
      className={`inline-flex min-h-[32px] items-center gap-1 rounded-full border px-2.5 text-[13px] font-semibold no-underline ${
        main ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-text"
      }`}
    >
      {card.label}
      {fresh ? <span className="text-[12px] font-normal text-muted">· new for you</span> : null}
    </Link>
  );
}

/**
 * Like / Not for me / New version / Delete for a person or a story (owner request 2026-12-16). Liked ones move to
 * the top, "not for me" to the bottom. Delete asks once, inline.
 */
function RateBar({ what, rating, onRate, onRedo, onDelete, redoing, disabled, testId }) {
  const [confirming, setConfirming] = useState(false);
  const chip = (on) =>
    `inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3 text-[14px] font-semibold disabled:opacity-50 ${
      on ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-text hover:bg-surface-2"
    }`;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2" data-testid={testId}>
      <button type="button" className={chip(rating === 1)} aria-pressed={rating === 1} aria-label={`Like ${what}`} disabled={disabled} onClick={() => onRate(rating === 1 ? 0 : 1)}>
        <Icon name="thumbUp" size={16} /> {rating === 1 ? "Liked" : "Like"}
      </button>
      <button type="button" className={chip(rating === -1)} aria-pressed={rating === -1} aria-label={`${what}: not for me`} disabled={disabled} onClick={() => onRate(rating === -1 ? 0 : -1)}>
        <Icon name="thumbDown" size={16} /> Not for me
      </button>
      {onRedo ? (
        <Button variant="text" icon="refresh" onClick={onRedo} loading={redoing} loadingLabel="Writing a new version…" disabled={disabled && !redoing} aria-label={`New version of ${what}`}>
          New version
        </Button>
      ) : null}
      {confirming ? (
        <span className="inline-flex items-center gap-1" role="group" aria-label={`Delete ${what}?`}>
          <span className="text-[14px]">Delete {what}?</span>
          <Button variant="danger-text" onClick={() => { setConfirming(false); onDelete(); }} disabled={disabled}>
            Delete
          </Button>
          <Button variant="text" onClick={() => setConfirming(false)}>
            Keep
          </Button>
        </span>
      ) : (
        <Button variant="text" icon="trash" onClick={() => setConfirming(true)} disabled={disabled} aria-label={`Delete ${what}`}>
          Delete
        </Button>
      )}
    </div>
  );
}

function Story({ story, fresh, phrases, controls, personId }) {
  const main = story.cards[0];
  const label = SKILL_CARD_BY_KEY[main]?.label ?? (story.kind === "practice" ? "Practice" : "About me");
  return (
    <li className={`rounded-md border border-border bg-surface p-4 ${story.rating === -1 ? "opacity-60" : ""}`} data-testid="sample-story" data-kind={story.kind} data-rating={story.rating}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-[17px] font-semibold">{story.title}</h4>
        {story.rating === 1 ? <span className="text-[13px] font-semibold text-accent">Liked</span> : null}
        {story.rating === -1 ? <span className="text-[13px] text-muted">Not for me</span> : null}
      </div>
      <p className="mt-1 text-[14px] text-muted">Question: {story.question}</p>
      {story.cards.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Cards this story shows">
          {story.cards.map((k, i) => (
            <CardChip key={k} cardKey={k} main={i === 0} fresh={fresh.has(k)} />
          ))}
        </div>
      ) : null}
      <p className="mt-3 whitespace-pre-line text-[16px] leading-relaxed" data-testid="sample-story-text">
        {highlightParts(story.text, story.phrases).map((part, i) =>
          part.key ? (
            <mark key={i} className="rounded-sm bg-accent-soft px-0.5 font-semibold text-accent" data-testid="key-phrase">
              {part.text}
            </mark>
          ) : (
            <Fragment key={i}>{part.text}</Fragment>
          )
        )}
      </p>
      {story.why ? (
        <p className="mt-3 rounded-sm bg-surface-2 px-3 py-2 text-[14px]">
          <span className="font-semibold">{story.kind === "interview" ? "Why it works: " : "What you can copy: "}</span>
          {story.why}
        </p>
      ) : null}
      {story.phrases.length ? (
        <div className="mt-3 rounded-md border border-accent/40 p-3" data-testid="sample-phrases">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-accent">
            <Icon name="star" size={16} /> Key phrases to reuse
          </p>
          <ul className="mt-1">
            {story.phrases.map((p) => (
              <PhraseRow
                key={p}
                en={p}
                sub={null}
                help={phraseCloze(p, label)}
                note="Sample story phrase"
                saved={phrases.saved.has(phraseKey(p))}
                onSaved={phrases.markSaved}
                canSpeak={phrases.canSpeak}
              />
            ))}
          </ul>
        </div>
      ) : null}
      {story.kind === "interview" && SKILL_CARD_BY_KEY[main] ? (
        <Button variant="secondary" className="mt-3" href={`/mall/${main}?q=${encodeURIComponent(story.question)}`}>
          Tell my version
        </Button>
      ) : null}
      {controls ? (
        <RateBar
          what={`"${story.title}"`}
          rating={story.rating}
          onRate={(r) => controls.rate(personId, story.id, r)}
          onRedo={controls.canAi ? () => controls.redo(personId, story.id) : null}
          onDelete={() => controls.remove(personId, story.id)}
          redoing={controls.isRedoing(personId, story.id)}
          disabled={controls.disabled}
          testId="story-controls"
        />
      ) : null}
    </li>
  );
}

function StoryGroup({ title, stories, fresh, phrases, testId, controls, personId }) {
  if (!stories.length) return null;
  return (
    <div data-testid={testId}>
      <h3 className="mb-2 text-[18px] font-semibold">{title}</h3>
      <ul className="space-y-3">
        {byRating(stories).map((s) => (
          <Story key={s.id} story={s} fresh={fresh} phrases={phrases} controls={controls} personId={personId} />
        ))}
      </ul>
    </div>
  );
}

/** Caps for "describe the person" (the server's DESCRIBE_FIELDS in ai/prompts/skill-avatars.js; kept in step). */
const DESCRIBE_MAX = { title: 100, level: 80, stack: 200, product: 200, team: 100, notes: 600 };
const EMPTY_DESCRIBE = { title: "", level: "", stack: "", product: "", team: "", notes: "" };

/**
 * [More people] opens this first (owner request 2026-12-18): describe who you want to meet, or leave it empty and
 * the AI chooses. One or two people.
 */
function DescribePeople({ onMake, onClose, loading }) {
  const [f, setF] = useState(EMPTY_DESCRIBE);
  const [count, setCount] = useState("2");
  const notesRef = useRef(null);
  const edit = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const tooLong = (k) => (f[k].length > DESCRIBE_MAX[k] ? `Keep this under ${DESCRIBE_MAX[k]} characters.` : undefined);
  const over = Object.keys(DESCRIBE_MAX).some((k) => tooLong(k));
  const field = (k, label, placeholder) => <TextField label={label} placeholder={placeholder} value={f[k]} onChange={edit(k)} maxLength={DESCRIBE_MAX[k] + 20} error={tooLong(k)} />;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!over) onMake(Number(count), f);
      }}
      className="rounded-md border border-accent/40 bg-surface p-4"
      data-testid="describe-people"
    >
      <h3 className="text-[18px] font-semibold">Who do you want to meet?</h3>
      <p className="mt-1 text-[14px] text-muted">Describe them, or leave any box empty and the AI will choose. Their stories will come from this job.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {field("title", "Job title", "For example: Senior Backend Engineer")}
        {field("level", "Level or experience", "For example: 8 years, senior")}
        {field("stack", "Tech stack", "For example: Java, Spring Boot, Kafka, Kubernetes")}
        {field("product", "Product they work on", "For example: a mobile banking app")}
        {field("team", "Team size", "For example: 6 engineers")}
      </div>
      <TextArea
        ref={notesRef}
        className="mt-3"
        label="Anything else (optional)"
        placeholder="For example: moved from QA to development, works with an offshore team, leads a migration"
        value={f.notes}
        onChange={edit("notes")}
        minHeight={72}
        error={tooLong("notes")}
        counter={{ text: `${f.notes.length}/${DESCRIBE_MAX.notes}`, over: f.notes.length > DESCRIBE_MAX.notes }}
      />
      <VoiceInput label="Speak about them" addLabel="Add to anything else" onAppend={(t) => setF((x) => ({ ...x, notes: joinSpoken(x.notes, t) }))} onTypeInstead={() => notesRef.current?.focus()} />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <span className="text-[14px] font-semibold" id="describe-count">How many</span>
        <Segmented ariaLabel="How many people" options={[{ value: "1", label: "1 person" }, { value: "2", label: "2 people" }]} value={count} onChange={setCount} />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="submit" loading={loading} loadingLabel="Starting…" disabled={over}>
          {count === "1" ? "Make this person" : "Make these people"}
        </Button>
        <Button variant="text" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Person({ avatar, fresh, phrases, more, controls }) {
  const first = firstName(avatar.name);
  const by = (kind) => avatar.stories.filter((s) => s.kind === kind);
  return (
    <section aria-labelledby="sample-person-name" data-testid="sample-person" className="space-y-5">
      <div className="flex items-start gap-4 rounded-md border border-border bg-surface p-4">
        <Avatar look={avatar.look} size={72} />
        <div className="min-w-0">
          <h2 id="sample-person-name" className="text-[20px] font-semibold">{avatar.name}</h2>
          <p className="text-[15px] text-muted">
            {avatar.role}
            {avatar.level ? ` · ${avatar.level}` : ""}
          </p>
          <p className="mt-2 text-[15px]">{avatar.bio}</p>
          {avatar.goal ? <p className="mt-1 text-[15px]"><span className="font-semibold">Goal: </span>{avatar.goal}</p> : null}
          {avatar.forYou ? <p className="mt-1 text-[15px] text-muted">{avatar.forYou}</p> : null}
          {controls ? (
            <RateBar
              what={avatar.name}
              rating={avatar.rating}
              onRate={(r) => controls.rate(avatar.id, null, r)}
              onRedo={controls.canAi ? () => controls.redo(avatar.id, null) : null}
              onDelete={() => controls.remove(avatar.id, null)}
              redoing={controls.isRedoing(avatar.id, null)}
              disabled={controls.disabled}
              testId="person-controls"
            />
          ) : null}
          {avatar.highlights?.length ? (
            <div className="mt-3">
              <p className="text-[13px] font-semibold uppercase tracking-wide text-muted">Key cards for this role</p>
              <div className="mt-1 flex flex-wrap gap-1.5" data-testid="sample-highlights">
                {avatar.highlights.map((k) => (
                  <CardChip key={k} cardKey={k} main fresh={fresh.has(k)} />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
      <StoryGroup title={`About ${first}`} stories={by("about")} fresh={fresh} phrases={phrases} testId="sample-about" controls={controls} personId={avatar.id} />
      <StoryGroup title={`How ${first} practiced`} stories={by("practice")} fresh={fresh} phrases={phrases} testId="sample-practice" controls={controls} personId={avatar.id} />
      <StoryGroup title="Interview stories" stories={by("interview")} fresh={fresh} phrases={phrases} testId="sample-interview" controls={controls} personId={avatar.id} />
      {more}
    </section>
  );
}

/** One collection ("me" or "ai"): its own saved people, form and background job. */
function TrackView({ track, onAllowed }) {
  const path = `/api/mall/samples?track=${track}`;
  const { status, data, error, refresh, setData } = useApi(path);
  const mall = useApi("/api/mall");
  const saved = useApi("/api/stories/phrases");
  const { aiUsage, user } = useUser();
  const canSpeak = useCanSpeak();
  const [goal, setGoal] = useState(null); // null until the user types: show the saved goal
  const [work, setWork] = useState(null); // same, for the description of their work
  const goalRef = useRef(null);
  const workRef = useRef(null);
  const [busy, setBusy] = useState(null); // the ask being sent: "new" | "more_people" | "more_stories"
  const [askError, setAskError] = useState(null); // {mode, error}
  const [pickedId, setPickedId] = useState(null);
  const [dismissed, setDismissed] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const [round, setRound] = useState(0); // "Check again" after giving up starts a new round of checks
  const [savedNow, setSavedNow] = useState(() => new Set());

  const set = data?.set ?? null;
  const working = set?.status === "generating";
  const job = set?.job ?? null;
  // Still waiting for the background worker after a minute: say so instead of spinning (owner report 2026-12-16).
  const stuck = working && set.phase === "queued" && Number(set.waitedMs) > 60_000;
  const spinning = working && !gaveUp && !stuck;
  const countRef = useRef(0); // people shown before a job finishes (to open the first new one)
  const redoAt = useRef(null); // where a regenerated person will appear
  const shownCount = set?.avatars?.length ?? 0;
  useEffect(() => {
    countRef.current = shownCount;
  }, [shownCount]);

  useEffect(() => {
    if (!working) return undefined;
    let stop = false;
    let timer;
    const began = Date.now();
    const tick = async () => {
      if (stop) return;
      if (Date.now() - began > POLL_MAX_MS) {
        setGaveUp(true);
        return;
      }
      try {
        const res = await api(path, { redirectOn401: false });
        if (stop) return;
        const before = countRef.current;
        setData(res); // also refreshes "queued"/"running" and how long it has waited
        if (res.set?.status !== "generating") {
          const people = res.set?.avatars ?? [];
          // A new set opens on its first person; more people open on the first new one.
          if (res.set?.status === "ready" && redoAt.current != null && people[redoAt.current]) setPickedId(people[redoAt.current].id);
          else if (res.set?.status === "ready" && people.length && (before === 0 || people.length > before)) setPickedId(people[before]?.id ?? people[0].id);
          redoAt.current = null;
          setDismissed(false);
          return;
        }
      } catch {
        // A dropped poll is not a failure: the job keeps running on the server. Check again.
      }
      timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [working, round, setData, path]);

  const allowed = data?.aiTrack?.allowed;
  useEffect(() => {
    if (typeof allowed === "boolean") onAllowed(allowed);
  }, [allowed, onAllowed]);

  const goalValue = goal ?? set?.goal ?? "";
  const workValue = user?.isAdmin ? (work ?? set?.work ?? "") : "";
  const tooLong = goalValue.length > GOAL_MAX || workValue.length > WORK_MAX;
  const notConfigured = aiUsage?.configured === false;
  const canAi = Boolean(aiUsage) && Number(aiUsage.budgetCents) > 0 && !notConfigured;
  const progress = mall.data?.progress ?? {};
  const fresh = new Set(Object.keys(progress).filter((k) => (progress[k]?.level ?? 0) === 0));
  const avatars = set?.avatars ?? [];
  const person = avatars.find((a) => a.id === pickedId) ?? byRating(avatars)[0];
  const limits = set?.limits ?? FALLBACK_LIMITS;
  const phrases = {
    saved: new Set([...(saved.data?.phrases ?? []).map((p) => phraseKey(p.en)), ...[...savedNow].map(phraseKey)]),
    markSaved: (en) => setSavedNow((s) => new Set(s).add(en)),
    canSpeak,
  };

  async function ask(mode, e, extra = {}) {
    e?.preventDefault?.();
    if (mode === "new" && tooLong) return;
    setBusy(mode);
    setAskError(null);
    setGaveUp(false);
    try {
      const body = mode === "new" ? { track, mode, goal: goalValue.trim() || null, ...(user?.isAdmin ? { work: workValue.trim() || null } : {}) } : mode === "more_stories" ? { track, mode, personId: extra.personId ?? person?.id } : { track, mode, ...extra };
      const res = await api("/api/mall/samples", { method: "POST", body, redirectOn401: false });
      setData((d) => ({ ...d, set: res.set }));
      if (mode === "new") {
        setGoal(null);
        setWork(null);
      }
      return true;
    } catch (err) {
      setAskError({ mode, error: err });
      return false;
    } finally {
      setBusy(null);
    }
  }
  const [describing, setDescribing] = useState(false);
  async function makePeople(count, f) {
    const describe = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
    if (await ask("more_people", null, { count, ...(Object.keys(describe).length ? { describe } : {}) })) setDescribing(false);
  }
  const [cancelling, setCancelling] = useState(false);
  async function cancelJob() {
    setCancelling(true);
    setAskError(null);
    try {
      setData(await api(path, { method: "DELETE", redirectOn401: false }));
      setGaveUp(false);
    } catch (err) {
      setAskError({ mode: "cancel", error: err });
    } finally {
      setCancelling(false);
    }
  }
  const workerNote = (() => {
    const w = data?.worker;
    if (!w) return null;
    if (w.state === "never_seen") return "The worker service has never checked in. Start or deploy the worker service on Railway.";
    if (w.state === "stale") return `The worker last checked in ${Math.max(1, Math.round((w.ageMs ?? 0) / 60000))} minutes ago, so it has probably stopped. Open the worker service on Railway, check its logs and restart it.`;
    if (w.state === "waiting_for_migrations") return "The worker is waiting for a database update. Check that the web service's last deploy (prisma migrate deploy) succeeded.";
    if (w.state === "ok") return "The worker is running, so it may be busy with other tasks. Give it a minute.";
    return null;
  })();
  const loadingFor = (mode, personId) => busy === mode || (spinning && job?.mode === mode && (mode !== "more_stories" || job?.personId === personId));
  const [editing, setEditing] = useState(false);
  async function edit(body) {
    setEditing(true);
    setAskError(null);
    try {
      setData(await api(path, { method: "PATCH", body: { track, ...body }, redirectOn401: false }));
    } catch (err) {
      setAskError({ mode: "edit", error: err });
    } finally {
      setEditing(false);
    }
  }
  const controls = {
    canAi,
    disabled: working || editing || Boolean(busy),
    rate: (personId, storyId, rating) => edit({ personId, ...(storyId ? { storyId } : {}), rating }),
    remove: (personId, storyId) => edit({ personId, ...(storyId ? { storyId } : {}), remove: true }),
    redo: (personId, storyId) => {
      if (storyId) return ask("redo_story", null, { personId, storyId });
      redoAt.current = avatars.findIndex((a) => a.id === personId); // open the new person when it's ready
      return ask("redo_person", null, { personId });
    },
    isRedoing: (personId, storyId) =>
      spinning && (storyId ? job?.mode === "redo_story" && job?.storyId === storyId : job?.mode === "redo_person" && job?.personId === personId),
  };
  const RETRY = { new: () => ask("new"), more_people: () => setDescribing(true), more_stories: () => ask("more_stories"), cancel: () => cancelJob() };
  // "Try again" on a failed set repeats the ask that failed (none when its person or story is gone).
  const retryFailed = (s) => {
    const f = s?.failed;
    if (!f || ["avatars_person_gone", "avatars_story_gone", "avatars_full", "ai_track_unavailable", "ai_story_unavailable", "ai_not_configured"].includes(s.errorCode)) return undefined;
    if (f.mode === "more_people") return () => setDescribing(true);
    if (f.mode === "new") return () => ask("new");
    return () => ask(f.mode, null, { personId: f.personId, ...(f.mode === "redo_story" ? { storyId: f.storyId } : {}) });
  };
  const errorFor = (mode) =>
    askError?.mode === mode || (mode === "edit" && askError?.mode?.startsWith("redo_")) ? (
      <ErrorAlert error={askError.error} onRetry={RETRY[mode]} onDismiss={() => setAskError(null)} compact className="mt-3" />
    ) : null;
  const workingLabel =
    job?.mode === "more_people"
      ? "Adding 2 more people"
      : job?.mode === "redo_person"
        ? "Writing a new person"
        : job?.mode === "redo_story"
          ? "Writing a new version of the story"
          : job?.mode === "more_stories"
        ? `Writing 3 more stories for ${firstName(avatars.find((a) => a.id === job.personId)?.name ?? "them")}`
        : "Writing your sample stories";

  const noAi = (
    <p className="mt-2 text-[15px] text-muted" data-testid="samples-no-ai">
      {notConfigured
        ? user?.isAdmin
          ? "AI isn't set up on this server yet. Add ANTHROPIC_API_KEY to both Railway services, then redeploy."
          : "AI isn't set up on this server yet. The administrator needs to add the Anthropic API key."
        : user?.isAdmin
          ? "Your AI budget is $0 a day. Open Admin → Users and set your budget."
          : "AI help isn't available on your account today. Your cards and stories still work."}
    </p>
  );

  return (
    <div>
      {track === "ai" ? (
        <p className="mb-4 text-[15px] text-muted" data-testid="samples-ai-intro">
          Very hard AI interview questions (building with LLMs, evaluation, AI security, cost, production problems), strong stories that answer them, and the people who tell them.
        </p>
      ) : null}
      {status === "error" && !data ? <ErrorState title="We couldn't load your sample stories." error={error} onRetry={refresh} /> : null}
      {!data && status !== "error" ? <Skeleton lines={5} height={22} label="Loading sample stories" /> : null}

      {data ? (
        <div className="space-y-5">
          <form onSubmit={(e) => ask("new", e)} className="rounded-md border border-border bg-surface p-4" data-testid="samples-form">
            <TextField
              ref={goalRef}
              label="Your career goal (optional)"
              placeholder="For example: become a tech lead in two years"
              value={goalValue}
              onChange={(e) => setGoal(e.target.value)}
              maxLength={GOAL_MAX + 50}
              error={goalValue.length > GOAL_MAX ? `Keep your goal under ${GOAL_MAX} characters.` : undefined}
              counter={{ text: `${goalValue.length}/${GOAL_MAX}`, over: goalValue.length > GOAL_MAX }}
            />
            <VoiceInput label="Speak your goal" addLabel="Add to my goal" showPrivacy onAppend={(t) => setGoal((g) => joinSpoken(g ?? set?.goal ?? "", t))} onTypeInstead={() => goalRef.current?.focus()} />
            {/* "Your work" is for admins only (owner decision 2026-12-16). */}
            {user?.isAdmin ? (
            <TextArea
              ref={workRef}
              className="mt-3"
              label="Your work (optional)"
              placeholder="For example: the product you build, its services and tools, how you deploy, and the hard parts of your job."
              helper="Only admins see this. Describe your product, systems, tools and hard parts. The people will work in the same field, with technical and behavioral stories from it."
              value={workValue}
              onChange={(e) => setWork(e.target.value)}
              minHeight={96}
              error={workValue.length > WORK_MAX ? `Keep your work description under ${WORK_MAX.toLocaleString("en-US")} characters.` : undefined}
              counter={{ text: `${workValue.length.toLocaleString("en-US")}/${WORK_MAX.toLocaleString("en-US")}`, over: workValue.length > WORK_MAX }}
            />
            ) : null}
            {user?.isAdmin ? (
            <VoiceInput label="Speak about your work" addLabel="Add to my work" onAppend={(t) => setWork((w) => joinSpoken(w ?? set?.work ?? "", t))} onTypeInstead={() => workRef.current?.focus()} />
            ) : null}
            {!data.profileFilled && !workValue ? (
              <p className="mt-2 text-[14px] text-muted" data-testid="samples-profile-hint">
                Add your job titles and skills in <Link href="/profile">Profile</Link> so these people are more like you.
              </p>
            ) : null}
            {canAi ? (
              <Button type="submit" className="mt-3" loading={loadingFor("new")} loadingLabel="Writing sample stories…" disabled={tooLong || (working && !loadingFor("new"))}>
                {avatars.length ? "Make a new set" : "Make sample stories"}
              </Button>
            ) : (
              noAi
            )}
            {avatars.length && canAi ? <p className="mt-2 text-[13px] text-muted">A new set replaces these people. To keep them, use More people or More stories instead.</p> : null}
            {errorFor("new")}
          </form>

          <div role="status" aria-live="polite">
            {spinning ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-accent-soft px-3 py-2" data-testid="samples-working">
                <p className="flex items-center gap-2 text-[15px] text-accent">
                  <Icon name="clock" size={18} />
                  <span>
                    {set.phase === "queued" ? "Starting… " : `${workingLabel}… `}
                    This takes a minute or two. You can leave this page: they&apos;ll be here when you come back.
                  </span>
                </p>
                <Button variant="text" onClick={cancelJob} loading={cancelling} loadingLabel="Cancelling…">
                  Cancel
                </Button>
              </div>
            ) : null}
          </div>
          {stuck && !gaveUp ? (
            <Alert tone="warning" compact title="Your sample stories haven't started yet." action={{ label: cancelling ? "Cancelling…" : "Cancel", onClick: cancelJob, disabled: cancelling }}>
              <span data-testid="samples-stuck">
                {user?.isAdmin
                  ? `The background worker hasn't picked up this task. ${workerNote ?? "Check that the worker service is running on Railway."} You can wait, or cancel and try again later.`
                  : "The background worker hasn't picked up this task yet. You can wait, or cancel and try again later. If this keeps happening, tell the administrator."}
              </span>
            </Alert>
          ) : null}
          {working && gaveUp ? (
            <Alert tone="warning" compact title="This is taking longer than usual." action={{ label: "Check again", onClick: () => { setGaveUp(false); setRound((r) => r + 1); } }} secondaryAction={{ label: "Cancel", onClick: cancelJob }}>
              Your sample stories may still be on the way. Check again in a minute, or cancel and try again.
            </Alert>
          ) : null}
          {errorFor("cancel")}
          {errorFor("edit")}
          {set?.status === "failed" && !dismissed && !askError ? (
            <ErrorAlert error={new ApiError({ code: set.errorCode || "avatars_failed" })} onRetry={retryFailed(set)} onDismiss={() => setDismissed(true)} compact />
          ) : null}

          {avatars.length ? (
            <>
              <p className="flex items-center gap-2 text-[14px] text-muted" data-testid="samples-fictional">
                <Icon name="info" size={16} />
                These are made-up people. Their stories were written by AI to show you how others talk about this work.
              </p>
              <div className="flex flex-wrap items-stretch gap-2">
                <div className="flex flex-wrap gap-2" role="group" aria-label="Choose a person">
                  {byRating(avatars).map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setPickedId(a.id)}
                      aria-pressed={a === person}
                      className={`inline-flex min-h-[56px] items-center gap-2 rounded-md border px-2 pr-3 text-left ${
                        a === person ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2"
                      } ${a.rating === -1 ? "opacity-60" : ""}`}
                    >
                      <Avatar look={a.look} size={40} />
                      <span>
                        <span className="flex items-center gap-1 text-[15px] font-semibold">
                          {a.rating === 1 ? <Icon name="thumbUp" size={14} /> : null}
                          {a.name}
                        </span>
                        <span className="block text-[13px] text-muted">{a.role}</span>
                      </span>
                    </button>
                  ))}
                </div>
                {canAi && avatars.length < limits.people ? (
                  <Button
                    variant="secondary"
                    icon="plus"
                    className="min-h-[56px]"
                    onClick={() => setDescribing((d) => !d)}
                    aria-expanded={describing}
                    loading={loadingFor("more_people")}
                    loadingLabel="Adding people…"
                    disabled={working && !loadingFor("more_people")}
                  >
                    More people
                  </Button>
                ) : null}
              </div>
              {describing && !working ? <DescribePeople onMake={makePeople} onClose={() => setDescribing(false)} loading={busy === "more_people"} /> : null}
              {errorFor("more_people")}
              {person ? (
                <Person
                  key={person.id}
                  controls={controls}
                  avatar={person}
                  fresh={fresh}
                  phrases={phrases}
                  more={
                    canAi ? (
                      <div className="rounded-md border border-dashed border-border p-4 text-center" data-testid="sample-more-stories">
                        {person.stories.length < limits.storiesPerPerson ? (
                          <>
                            <p className="text-[15px] text-muted">Want more from {firstName(person.name)}? Get another practice story and two more interview answers.</p>
                            <Button variant="secondary" icon="plus" className="mt-2" onClick={() => ask("more_stories")} loading={loadingFor("more_stories", person.id)} loadingLabel="Writing stories…" disabled={working && !loadingFor("more_stories", person.id)}>
                              More stories from {firstName(person.name)}
                            </Button>
                          </>
                        ) : (
                          <p className="text-[15px] text-muted">{firstName(person.name)} has told all {limits.storiesPerPerson} stories. Try More people for new ones.</p>
                        )}
                        {errorFor("more_stories")}
                      </div>
                    ) : null
                  }
                />
              ) : null}
            </>
          ) : !busy && !working ? (
            <p className="text-[15px] text-muted" data-testid="samples-empty">
              {track === "ai"
                ? "No AI engineering stories yet. Make some to meet three people who work on AI and read how they answer the hardest AI interview questions."
                : "No sample stories yet. Make some to meet three people with jobs like yours: who they are, how they practiced, and how they answer interview questions."}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const TRACKS = [
  { value: "me", label: "People like me" },
  { value: "ai", label: "AI engineering" },
];

export default function SamplesPage() {
  const [track, setTrack] = useState("me");
  // The AI engineering collection shows for admins and users with an AI role or goal (owner decision 2026-12-16).
  const [aiAllowed, setAiAllowed] = useState(false);
  const onAllowed = useCallback((v) => {
    setAiAllowed(v);
    if (!v) setTrack("me");
  }, []);
  return (
    <div className="max-w-[860px]">
      <PageHeader title="Skill Mall" subtitle="Read stories from people like you: who they are, how they practiced, and how they answer. Then tell your own version." />
      <MallTabs current="/mall/samples" />
      {aiAllowed ? (
        <div className="mb-4" data-testid="samples-tracks">
          <Segmented ariaLabel="Which sample stories" options={TRACKS} value={track} onChange={setTrack} />
        </div>
      ) : null}
      <TrackView key={track} track={track} onAllowed={onAllowed} />
    </div>
  );
}
