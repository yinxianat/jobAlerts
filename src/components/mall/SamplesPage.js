"use client";
/**
 * /mall/samples, the Skill Mall's "Sample stories" tab (owner request 2026-12-16, TEAM-BRIEF "SKILL MALL: SAMPLE
 * STORIES"). AI-written fictional people like the user (role, skills, level, career goal). Pick a person to read
 * their stories; each story highlights the cards it shows, and "Tell my version" opens that card with the same
 * question ready. They are clearly labelled as made up.
 * Writing a set takes a minute or two, so [Make sample stories] starts a background job and the page checks back
 * every 3 s; the user can leave and come back.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { ApiError, api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import { SKILL_CARD_BY_KEY } from "#lib/catalog/skill-cards.js";
import { useUser } from "@/components/app/UserContext.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextField } from "@/components/ui/Field.js";
import Icon from "@/components/ui/icons.js";
import { ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import Avatar from "./Avatar.js";
import MallTabs from "./MallTabs.js";

const GOAL_MAX = 200;
/** While a set is being written: check every 3 s, for at most 5 minutes (the job itself stops at 3). */
const POLL_MS = 3000;
const POLL_MAX_MS = 5 * 60 * 1000;

/** A card chip linking to the card. `fresh` marks a card the user hasn't started yet. */
function CardChip({ cardKey, main = false, fresh = false }) {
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

function Story({ story, fresh }) {
  const main = story.cards[0];
  return (
    <li className="rounded-md border border-border bg-surface p-4" data-testid="sample-story">
      <h3 className="text-[17px] font-semibold">{story.title}</h3>
      <p className="mt-1 text-[14px] text-muted">Question: {story.question}</p>
      <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Cards this story shows">
        {story.cards.map((k, i) => (
          <CardChip key={k} cardKey={k} main={i === 0} fresh={fresh.has(k)} />
        ))}
      </div>
      <p className="mt-3 whitespace-pre-line text-[16px] leading-relaxed">{story.text}</p>
      {story.why ? (
        <p className="mt-3 rounded-sm bg-surface-2 px-3 py-2 text-[14px]">
          <span className="font-semibold">Why it works: </span>
          {story.why}
        </p>
      ) : null}
      {SKILL_CARD_BY_KEY[main] ? (
        <Button variant="secondary" className="mt-3" href={`/mall/${main}?q=${encodeURIComponent(story.question)}`}>
          Tell my version
        </Button>
      ) : null}
    </li>
  );
}

function Person({ avatar, fresh }) {
  return (
    <section aria-labelledby="sample-person-name" data-testid="sample-person">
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
      <ul className="mt-3 space-y-3">
        {avatar.stories.map((s, i) => (
          <Story key={`${i}-${s.title}`} story={s} fresh={fresh} />
        ))}
      </ul>
    </section>
  );
}

export default function SamplesPage() {
  const { status, data, error, refresh, setData } = useApi("/api/mall/samples");
  const mall = useApi("/api/mall");
  const { aiUsage, user } = useUser();
  const [goal, setGoal] = useState(null); // null until the user types: show the saved goal
  const [busy, setBusy] = useState(false);
  const [makeError, setMakeError] = useState(null);
  const [picked, setPicked] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const [round, setRound] = useState(0); // "Check again" after giving up starts a new round of checks

  const set = data?.set ?? null;
  const working = set?.status === "generating";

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
        const res = await api("/api/mall/samples", { redirectOn401: false });
        if (stop) return;
        if (res.set?.status !== "generating") {
          setData(res);
          setPicked(0);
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
  }, [working, round, setData]);

  const goalValue = goal ?? set?.goal ?? "";
  const notConfigured = aiUsage?.configured === false;
  const canAi = Boolean(aiUsage) && Number(aiUsage.budgetCents) > 0 && !notConfigured;
  const progress = mall.data?.progress ?? {};
  const fresh = new Set(Object.keys(progress).filter((k) => (progress[k]?.level ?? 0) === 0));
  const avatars = set?.avatars ?? [];
  const person = avatars[Math.min(picked, avatars.length - 1)];

  async function make(e) {
    e?.preventDefault();
    if (goalValue.length > GOAL_MAX) return;
    setBusy(true);
    setMakeError(null);
    setGaveUp(false);
    try {
      const res = await api("/api/mall/samples", { method: "POST", body: { goal: goalValue.trim() || null }, redirectOn401: false });
      setData((d) => ({ ...d, set: res.set }));
      setGoal(null);
    } catch (err) {
      setMakeError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-[860px]">
      <PageHeader title="Skill Mall" subtitle="Read stories from people like you. See which cards they show, then tell your own version." />
      <MallTabs current="/mall/samples" />

      {status === "error" && !data ? <ErrorState title="We couldn't load your sample stories." error={error} onRetry={refresh} /> : null}
      {!data && status !== "error" ? <Skeleton lines={5} height={22} label="Loading sample stories" /> : null}

      {data ? (
        <div className="space-y-5">
          <form onSubmit={make} className="rounded-md border border-border bg-surface p-4" data-testid="samples-form">
            <TextField
              label="Your career goal (optional)"
              placeholder="For example: become a tech lead in two years"
              value={goalValue}
              onChange={(e) => setGoal(e.target.value)}
              maxLength={GOAL_MAX + 50}
              error={goalValue.length > GOAL_MAX ? `Keep your goal under ${GOAL_MAX} characters.` : undefined}
              counter={{ text: `${goalValue.length}/${GOAL_MAX}`, over: goalValue.length > GOAL_MAX }}
            />
            {!data.profileFilled ? (
              <p className="mt-2 text-[14px] text-muted" data-testid="samples-profile-hint">
                Add your job titles and skills in <Link href="/profile">Profile</Link> so these people are more like you.
              </p>
            ) : null}
            {canAi ? (
              <Button type="submit" className="mt-3" loading={busy || working} loadingLabel="Writing sample stories…" disabled={goalValue.length > GOAL_MAX}>
                {set ? "Make new sample stories" : "Make sample stories"}
              </Button>
            ) : (
              <p className="mt-2 text-[15px] text-muted" data-testid="samples-no-ai">
                {notConfigured
                  ? user?.isAdmin
                    ? "AI isn't set up on this server yet. Add ANTHROPIC_API_KEY to both Railway services, then redeploy."
                    : "AI isn't set up on this server yet. The administrator needs to add the Anthropic API key."
                  : user?.isAdmin
                    ? "Your AI budget is $0 a day. Open Admin → Users and set your budget."
                    : "AI help isn't available on your account today. Your cards and stories still work."}
              </p>
            )}
            <div role="status" aria-live="polite">
              {working && !gaveUp ? (
                <p className="mt-2 text-[14px] text-muted" data-testid="samples-working">
                  Writing your sample stories. This takes a minute or two. You can leave this page: they&apos;ll be here when you come back.
                </p>
              ) : null}
            </div>
            {working && gaveUp ? (
              <Alert tone="warning" compact className="mt-3" title="This is taking longer than usual." action={{ label: "Check again", onClick: () => { setGaveUp(false); setRound((r) => r + 1); } }}>
                Your sample stories may still be on the way. Check again in a minute.
              </Alert>
            ) : null}
            {set?.status === "failed" && !dismissed && !makeError ? (
              <ErrorAlert error={new ApiError({ code: set.errorCode || "avatars_failed" })} onRetry={make} onDismiss={() => setDismissed(true)} compact className="mt-3" />
            ) : null}
            {makeError ? <ErrorAlert error={makeError} onRetry={make} onDismiss={() => setMakeError(null)} compact className="mt-3" /> : null}
          </form>

          {avatars.length ? (
            <>
              <p className="flex items-center gap-2 text-[14px] text-muted" data-testid="samples-fictional">
                <Icon name="info" size={16} />
                These are made-up people. Their stories were written by AI to show you how others talk about this work.
              </p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Choose a person">
                {avatars.map((a, i) => (
                  <button
                    key={`${i}-${a.name}`}
                    type="button"
                    onClick={() => setPicked(i)}
                    aria-pressed={a === person}
                    className={`inline-flex min-h-[56px] items-center gap-2 rounded-md border px-2 pr-3 text-left ${
                      a === person ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2"
                    }`}
                  >
                    <Avatar look={a.look} size={40} />
                    <span>
                      <span className="block text-[15px] font-semibold">{a.name}</span>
                      <span className="block text-[13px] text-muted">{a.role}</span>
                    </span>
                  </button>
                ))}
              </div>
              {person ? <Person key={picked} avatar={person} fresh={fresh} /> : null}
            </>
          ) : !busy && !working ? (
            <p className="text-[15px] text-muted" data-testid="samples-empty">
              No sample stories yet. Make some to meet three people with jobs like yours and read how they answer interview questions.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
