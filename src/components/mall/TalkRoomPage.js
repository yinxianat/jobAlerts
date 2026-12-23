"use client";
/**
 * /mall/talk/[roomId], one Daily talk room (owner request 2026-12-21): a group chat where the user's sample people swap
 * the phrases and stories that worked in their interviews, about the room's field and product. One talk per day
 * (pick a day to read an older one). Opening the room makes today's talk if the 06:00 run hasn't. The user can ask or
 * comment (typed or spoken); the people answer them first, then talk on. Key phrases are highlighted, with Listen and
 * Save. The room's settings can be changed, and the room deleted.
 *
 * Writing happens in a background job and the page checks every 3 s, like Job prep.
 */
import { Fragment, useEffect, useRef, useState } from "react";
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
import { TextArea } from "@/components/ui/Field.js";
import Icon from "@/components/ui/icons.js";
import { Badge, ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import VoiceInput from "@/components/stories/VoiceInput.js";
import Avatar from "./Avatar.js";
import { PhraseRow, phraseCloze, useCanSpeak } from "./CardPage.js";
import MallTabs from "./MallTabs.js";
import { CardChip } from "./SamplesPage.js";
import TalkRoomForm from "./TalkRoomForm.js";
import { TALK_SUBTITLE } from "./TalkListPage.js";
import { NoAi, joinSpoken, useAiAccess, usePollWhileWorking, workerNoteFor } from "./aiShared.js";

const MESSAGE_MAX = 1000;
/** Codes after which trying the same round again can't help. */
const NO_RETRY = new Set(["talk_not_found", "talk_room_not_found", "ai_story_unavailable", "ai_not_configured", "ai_budget_reached", "talk_daily_limit"]);

function dayLabel(day, today) {
  if (day === today) return "Today";
  const d = new Date(`${day}T12:00:00Z`);
  const y = new Date(`${today}T12:00:00Z`);
  if (Math.round((y - d) / 86_400_000) === 1) return "Yesterday";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function names(speakers) {
  const n = speakers.map((s) => s.name.split(" ")[0]);
  return n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n.at(-1)}` : n[0] ?? "Your people";
}

function Highlighted({ text, phrases }) {
  return (
    <p className="whitespace-pre-line text-[16px] leading-relaxed" data-testid="talk-text">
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

function Message({ m, speaker, phrases }) {
  if (m.by === "you") {
    return (
      <li className="flex justify-end" data-testid="talk-message" data-by="you">
        <div className="max-w-[85%] rounded-md bg-accent-soft px-3 py-2">
          <p className="text-[13px] font-semibold text-accent">You</p>
          <p className="whitespace-pre-line text-[16px]">{m.text}</p>
        </div>
      </li>
    );
  }
  const main = m.cards?.[0];
  const label = SKILL_CARD_BY_KEY[main]?.label ?? "Daily talk";
  return (
    <li data-testid="talk-message" data-by="them">
      <div className="min-w-0 rounded-md border border-border bg-surface px-3 py-2">
        <p className="flex flex-wrap items-center gap-x-2 text-[13px]">
          <Avatar look={speaker?.look ?? {}} size={36} className="flex-none" />
          <span className="font-semibold">{speaker?.name ?? "Someone"}</span>
          {speaker?.role ? <span className="text-muted">{speaker.role}</span> : null}
          {m.toYou ? (
            <Badge tone="info" className="ml-auto">
              To you
            </Badge>
          ) : null}
        </p>
        <div className="mt-1">
          <Highlighted text={m.text} phrases={m.phrases} />
        </div>
        {m.cards?.length ? (
          <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Cards this shows">
            {m.cards.map((k, i) => (
              <CardChip key={k} cardKey={k} main={i === 0} />
            ))}
          </div>
        ) : null}
        {m.phrases?.length ? (
          <ul className="mt-2 border-t border-border pt-1" aria-label="Key phrases to reuse" data-testid="talk-phrases">
            {m.phrases.map((p) => (
              <PhraseRow key={p} en={p} sub={null} help={phraseCloze(p, label)} note="Daily talk phrase" saved={phrases.saved.has(phraseKey(p))} onSaved={phrases.markSaved} canSpeak={phrases.canSpeak} />
            ))}
          </ul>
        ) : null}
        {m.kind === "story" && SKILL_CARD_BY_KEY[main] ? (
          <Button variant="text" className="mt-1" href={`/mall/${main}`}>
            Tell my version
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export default function TalkRoomPage({ roomId }) {
  const router = useRouter();
  const [day, setDay] = useState(null); // null = today
  const path = `/api/mall/talk/${roomId}${day ? `?date=${day}` : ""}`;
  const { status, data, error, refresh, setData } = useApi(path);
  const list = useApi("/api/mall/talk");
  const saved = useApi("/api/stories/phrases");
  const canSpeak = useCanSpeak();
  const { canAi, isAdmin } = useAiAccess();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(null); // "today" | "reply" | "retry"
  const [askError, setAskError] = useState(null); // {where, error}
  const [dismissed, setDismissed] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const [round, setRound] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [savedNow, setSavedNow] = useState(() => new Set());
  const [emptyMsg, setEmptyMsg] = useState(false);
  const started = useRef(false);
  const textRef = useRef(null);
  const endRef = useRef(null);

  const room = data?.room ?? null;
  const talk = data?.talk ?? null;
  const today = data?.today ?? null;
  const isToday = !day || day === today;
  const working = talk?.status === "generating";
  const stuck = working && talk.phase === "queued" && Number(talk.waitedMs) > 60_000;
  const spinning = working && !gaveUp && !stuck;

  usePollWhileWorking({
    path,
    working,
    round,
    onData: (res) => {
      setData(res);
      if (res.talk?.status !== "generating") {
        setDismissed(false);
        return "done";
      }
      return undefined;
    },
    onGaveUp: () => setGaveUp(true),
  });

  async function ask(body, where = "top") {
    setBusy(body.mode);
    setAskError(null);
    setGaveUp(false);
    try {
      const res = await api(`/api/mall/talk/${roomId}`, { method: "POST", body, redirectOn401: false });
      setData((d) => ({ ...d, talk: res.talk }));
      return true;
    } catch (err) {
      setAskError({ where, error: err });
      return false;
    } finally {
      setBusy(null);
    }
  }

  // Opening the room makes today's talk when the 06:00 run hasn't (once per visit).
  useEffect(() => {
    if (!data || !isToday || data.talk || !canAi || started.current) return;
    started.current = true;
    queueMicrotask(() => ask({ mode: "today" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, isToday, canAi]);

  async function send(e) {
    e?.preventDefault?.();
    const t = text.trim();
    if (!t || t.length > MESSAGE_MAX || !talk) {
      if (!t) setEmptyMsg(true);
      textRef.current?.focus();
      return;
    }
    if (await ask({ mode: "reply", talkId: talk.id, text: t }, "compose")) {
      setText("");
      queueMicrotask(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }));
    }
  }
  function retrySend() {
    send();
  }
  async function cancelJob() {
    if (!talk) return;
    setCancelling(true);
    setAskError(null);
    try {
      const res = await api(`/api/mall/talk/${roomId}?talk=${talk.id}`, { method: "DELETE", redirectOn401: false });
      setData((d) => ({ ...d, talk: res.talk }));
      setGaveUp(false);
    } catch (err) {
      setAskError({ where: "top", error: err });
    } finally {
      setCancelling(false);
    }
  }
  async function saveRoom(body) {
    const res = await api(`/api/mall/talk/${roomId}`, { method: "PATCH", body, redirectOn401: false });
    setData((d) => ({ ...d, room: res.room }));
    setEditing(false);
  }
  async function removeRoom() {
    setDeleting(true);
    setAskError(null);
    try {
      await api(`/api/mall/talk/${roomId}`, { method: "DELETE", redirectOn401: false });
      router.push("/mall/talk");
    } catch (err) {
      setAskError({ where: "delete", error: err });
      setDeleting(false);
    }
  }

  const speakers = talk?.speakers ?? [];
  const byId = new Map(speakers.map((s) => [s.id, s]));
  const messages = talk?.messages ?? [];
  const phrases = {
    saved: new Set([...(saved.data?.phrases ?? []).map((p) => phraseKey(p.en)), ...[...savedNow].map(phraseKey)]),
    markSaved: (en) => setSavedNow((s) => new Set(s).add(en)),
    canSpeak,
  };
  const days = data?.days ?? [];
  const dayList = today && !days.some((d) => d.localDate === today) ? [{ localDate: today, topic: null }, ...days] : days;
  const failed = talk?.status === "failed" ? talk.failed : null;
  const retryFailed = failed && !NO_RETRY.has(talk.errorCode) && canAi ? () => ask({ mode: "retry", talkId: talk.id }) : undefined;
  const workerNote = isAdmin ? workerNoteFor(data?.worker) : null;
  const errorFor = (where, onRetry) =>
    askError?.where === where ? <ErrorAlert error={askError.error} onRetry={onRetry} onDismiss={() => setAskError(null)} compact className="mt-3" /> : null;
  const tooLong = text.trim().length > MESSAGE_MAX;
  const admin = isAdmin && list.data?.canUseWork ? { hasWork: Boolean(list.data.hasWork) } : null;

  return (
    <div className="max-w-[860px]">
      <PageHeader title="Skill Mall" subtitle={TALK_SUBTITLE} />
      <MallTabs current="/mall/talk" />
      <Link href="/mall/talk" className="mb-3 inline-flex min-h-[44px] items-center gap-1 text-[15px]">
        ← All chat rooms
      </Link>

      {status === "error" && !data ? <ErrorState title="We couldn't load this talk room." error={error} onRetry={refresh} /> : null}
      {!data && status !== "error" ? <Skeleton lines={6} height={22} label="Loading this talk room" /> : null}

      {room ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-[22px] font-semibold" data-testid="talk-room-name">
                {room.name}
              </h2>
              <p className="text-[14px] text-muted" data-testid="talk-room-summary">
                {[room.industry, room.product, room.role, room.level].filter(Boolean).join(" · ")}
                {room.useWork ? " · with your work" : ""}
              </p>
            </div>
            {!editing ? (
              <Button variant="text" icon="pencil" onClick={() => setEditing(true)}>
                Edit room
              </Button>
            ) : null}
          </div>
          {editing ? (
            <div>
              <p className="mb-2 text-[14px] text-muted">New settings are used from the next round and tomorrow&apos;s talk.</p>
              <TalkRoomForm initial={room} submitLabel="Save room" onSubmit={saveRoom} onCancel={() => setEditing(false)} admin={admin} testId="talk-room-edit" />
            </div>
          ) : null}

          {dayList.length > 1 ? (
            <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Pick a day">
              {dayList.map((d) => {
                const on = (day ?? today) === d.localDate;
                return (
                  <button
                    key={d.localDate}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setDay(d.localDate === today ? null : d.localDate);
                      setAskError(null);
                      setGaveUp(false);
                    }}
                    className={`min-h-[44px] flex-none rounded-md border px-3 text-[14px] font-semibold ${on ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface hover:bg-surface-2"}`}
                    data-testid="talk-day"
                  >
                    {today ? dayLabel(d.localDate, today) : d.localDate}
                  </button>
                );
              })}
            </div>
          ) : null}

          {talk ? (
            <section aria-labelledby="talk-topic" data-testid="talk">
              <p className="text-[13px] font-semibold uppercase tracking-wide text-muted">{today ? dayLabel(talk.localDate, today) : talk.localDate}&apos;s topic</p>
              <h3 id="talk-topic" className="text-[19px] font-semibold" data-testid="talk-topic">
                {talk.topic ?? "Today's talk"}
              </h3>
              {speakers.length ? (
                <ul className="mt-2 flex flex-wrap gap-3" aria-label="Who's talking" data-testid="talk-speakers">
                  {speakers.map((s) => (
                    <li key={s.id} className="flex items-center gap-2">
                      <Avatar look={s.look ?? {}} size={36} />
                      <span className="text-[14px]">
                        <span className="font-semibold">{s.name}</span>
                        {s.guest ? <span className="text-muted"> · guest</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-2 flex items-center gap-2 text-[13px] text-muted" data-testid="talk-fictional">
                <Icon name="info" size={16} />
                These are made-up people. AI writes their talk so you can learn phrases and stories that work in interviews.
              </p>
            </section>
          ) : null}

          <div role="status" aria-live="polite">
            {spinning ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-accent-soft px-3 py-2" data-testid="talk-working">
                <p className="flex items-center gap-2 text-[15px] text-accent">
                  <Icon name="clock" size={18} />
                  <span>
                    {talk.phase === "queued" ? "Starting… " : talk.job?.mode === "reply" ? `${names(speakers)} are reading your message… ` : `${speakers.length ? names(speakers) : "Your people"} are talking… `}
                    This takes about a minute. You can leave this page: the talk will be here when you come back.
                  </span>
                </p>
                <Button variant="text" onClick={cancelJob} loading={cancelling} loadingLabel="Stopping…">
                  Stop
                </Button>
              </div>
            ) : null}
            {working && stuck && !gaveUp ? (
              <Alert tone="warning" compact title="This hasn't started yet." action={{ label: "Stop", onClick: cancelJob, disabled: cancelling }} secondaryAction={{ label: "Keep waiting", onClick: () => setRound((r) => r + 1) }}>
                <span data-testid="talk-stuck">{workerNote ?? "The background worker hasn't picked up this talk yet. You can wait, or stop and try again later. If this keeps happening, tell the administrator."}</span>
              </Alert>
            ) : null}
            {working && gaveUp ? (
              <Alert tone="warning" compact title="This is taking longer than usual." action={{ label: "Check again", onClick: () => { setGaveUp(false); setRound((r) => r + 1); } }} secondaryAction={{ label: "Stop", onClick: cancelJob }}>
                The talk may still be on the way. Check again in a minute, or stop and try again.
              </Alert>
            ) : null}
            {!talk && busy === "today" ? (
              <p className="flex items-center gap-2 rounded-md bg-accent-soft px-3 py-2 text-[15px] text-accent" data-testid="talk-starting">
                <Icon name="clock" size={18} /> Starting today&apos;s talk…
              </p>
            ) : null}
          </div>
          {errorFor("top", isToday && !talk ? () => ask({ mode: "today" }) : undefined)}
          {failed && !dismissed && !askError ? (
            <div data-testid="talk-failed">
              <ErrorAlert error={new ApiError({ code: talk.errorCode || "talk_failed" })} onRetry={retryFailed} onDismiss={() => setDismissed(true)} compact />
            </div>
          ) : null}
          {!canAi ? <NoAi testId="talk-no-ai" /> : null}
          {!talk && !isToday && status === "ready" ? <p className="text-[15px] text-muted">There&apos;s no talk for this day.</p> : null}

          {messages.length ? (
            <ol className="space-y-3" data-testid="talk-messages" aria-label="Messages">
              {messages.map((m, i) => (
                <Fragment key={m.id}>
                  {i > 0 && m.by === "you" && messages[i - 1].by !== "you" ? <li aria-hidden="true" className="border-t border-dashed border-border" /> : null}
                  <Message m={m} speaker={byId.get(m.by)} phrases={phrases} />
                </Fragment>
              ))}
            </ol>
          ) : null}
          <div ref={endRef} />

          {talk && canAi && talk.status !== "failed" ? (
            <form onSubmit={send} className="rounded-md border border-border bg-surface p-4" data-testid="talk-compose" noValidate>
              <TextArea
                ref={textRef}
                label="Ask or comment"
                placeholder="For example: How would you explain an outage that was your fault? Or share a phrase and ask if it sounds good."
                helper="They'll answer you first, then keep talking."
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setEmptyMsg(false);
                  if (askError?.where === "compose") setAskError(null);
                }}
                minHeight={72}
                error={tooLong ? `Keep your message under ${MESSAGE_MAX.toLocaleString("en-US")} characters.` : emptyMsg ? "Type or speak your question or comment first." : undefined}
                counter={{ text: `${text.trim().length}/${MESSAGE_MAX.toLocaleString("en-US")}`, over: tooLong }}
              />
              <VoiceInput label="Speak your message" addLabel="Add to message" showPrivacy onAppend={(t) => setText((x) => joinSpoken(x, t))} onTypeInstead={() => textRef.current?.focus()} />
              <Button type="submit" className="mt-3" loading={busy === "reply"} loadingLabel="Sending…" disabled={working || tooLong || Boolean(busy)}>
                Send
              </Button>
              {working ? <p className="mt-2 text-[13px] text-muted">You can send when this round is done.</p> : null}
              {askError?.where === "compose" ? <ErrorAlert error={askError.error} onRetry={retrySend} onDismiss={() => setAskError(null)} compact className="mt-3" /> : null}
            </form>
          ) : null}

          <div className="border-t border-border pt-4">
            {confirmDelete ? (
              <span className="inline-flex flex-wrap items-center gap-2" role="group" aria-label="Delete this room?">
                <span className="text-[15px]">Delete this room and all its talks? This can&apos;t be undone.</span>
                <Button variant="danger-text" onClick={removeRoom} loading={deleting} loadingLabel="Deleting…">
                  Delete
                </Button>
                <Button variant="text" onClick={() => setConfirmDelete(false)} disabled={deleting}>
                  Keep
                </Button>
              </span>
            ) : (
              <Button variant="text" icon="trash" onClick={() => setConfirmDelete(true)}>
                Delete this room
              </Button>
            )}
            {errorFor("delete", removeRoom)}
          </div>
        </div>
      ) : null}
    </div>
  );
}
