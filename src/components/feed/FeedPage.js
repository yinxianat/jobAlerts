"use client";
/**
 * /stories/questions (DQ-1): the Daily Questions feed. Today / History.
 *
 * Today: GET /api/feed never writes, so when the day's status is "none" this page asks for the batch with
 * POST /api/feed/generate (once per visit) and shows WorkProgress "Preparing today's questions… usually under
 * a minute" while the worker runs. A paused feed waits for the user. Library and failed days say why and what
 * to do next. "Give me more" asks for one extra batch (admins may ask again). Every error has copy and a
 * recovery action.
 */
import StoriesTabs from "@/components/stories/StoriesTabs.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import Alert from "@/components/ui/Alert.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import Tabs from "@/components/ui/Tabs.js";
import WorkProgress from "@/components/WorkProgress.js";
import QuestionCard from "./QuestionCard.js";

const PROGRESS = { label: "Preparing today's questions", expectedText: "usually under a minute", expectedSeconds: [20, 60] };

function DayNotice({ feed, onShowLibrary, busy }) {
  const { day, preferencesSaved, aiAvailable } = feed;
  if (day.status === "paused") {
    return (
      <Alert tone="info" title="Your daily questions are paused" action={{ label: "Resume in settings", href: "/stories/questions/settings" }} secondaryAction={{ label: busy ? "Loading…" : "Show library questions", onClick: onShowLibrary }}>
        We won&apos;t prepare new questions until you resume. You can still practise with library questions.
      </Alert>
    );
  }
  if (day.status === "failed") {
    return (
      <Alert tone="warning" title="We couldn't write new questions today">
        These are library questions instead. Try again later with Give me more, or come back tomorrow.
      </Alert>
    );
  }
  if (day.status === "fallback" || feed.questions.some((q) => q.source === "library")) {
    if (!preferencesSaved) {
      return (
        <Alert tone="info" title="Library questions for now" action={{ label: "Set your preferences", href: "/stories/questions/settings" }}>
          Tell us your tech stack, level and goals to get questions written for you.
        </Alert>
      );
    }
    if (!aiAvailable) {
      return (
        <Alert tone="info" title="Library questions">
          AI questions aren&apos;t turned on for your account, so these come from our library. They cost nothing. An administrator can turn AI on.
        </Alert>
      );
    }
    return (
      <Alert tone="info" title="Library questions today">
        AI questions weren&apos;t available (today&apos;s AI budget may be used up), so these come from our library. New questions come tomorrow.
      </Alert>
    );
  }
  return null;
}

function TodayTab() {
  const { status, data, error, refresh, setData } = useApi("/api/feed");
  const [workItemId, setWorkItemId] = useState(null);
  const [startError, setStartError] = useState(null);
  const [moreError, setMoreError] = useState(null);
  const [busy, setBusy] = useState(null); // "generate" | "more"
  const asked = useRef(false);

  const start = useCallback(async (path, kind) => {
    setBusy(kind);
    setStartError(null);
    setMoreError(null);
    try {
      const r = await api(path, { method: "POST", body: {} });
      if (r?.workItemId) setWorkItemId(r.workItemId);
      else refresh();
    } catch (err) {
      if (kind === "more") setMoreError(err);
      else setStartError(err);
    } finally {
      setBusy(null);
    }
  }, [refresh]);

  // Ask for today's batch once per visit, only when the day has none (GET never writes).
  useEffect(() => {
    if (status !== "ready" || !data || asked.current) return;
    if (data.day.status === "none") {
      asked.current = true;
      queueMicrotask(() => start("/api/feed/generate", "generate"));
    }
  }, [status, data, start]);

  const activeId = workItemId || (data?.day.status === "generating" ? data.day.workItemId : null);
  const finish = useCallback(() => {
    setWorkItemId(null);
    refresh();
  }, [refresh]);

  if (status === "loading" && !data) return <Skeleton variant="card" count={3} label="Loading today's questions" />;
  if (status === "error" && !data) return <ErrorState title="We couldn't load today's questions" error={error} onRetry={refresh} />;

  const questions = data.questions;
  const update = (q) => setData((d) => ({ ...d, questions: d.questions.map((x) => (x.id === q.id ? q : x)) }));

  return (
    <div className="flex flex-col gap-4">
      {status === "error" ? <ErrorAlert error={error} context="load" onRetry={refresh} compact /> : null}
      {startError ? <ErrorAlert error={startError} context="load" onRetry={() => start("/api/feed/generate", "generate")} onDismiss={() => setStartError(null)} /> : null}
      {activeId ? (
        <WorkProgress key={activeId} id={activeId} {...PROGRESS} cancellable={false} onDone={finish} onFailed={finish} onRetry={finish} />
      ) : (
        <DayNotice feed={data} busy={busy === "generate"} onShowLibrary={() => start("/api/feed/generate", "generate")} />
      )}

      {!activeId && questions.length === 0 && data.day.status !== "paused" && data.day.status !== "none" ? (
        <EmptyState
          title="No new questions right now"
          body="You've seen every question we could find for your settings. Widen your themes or kinds to get more."
          action={{ label: "Change settings", href: "/stories/questions/settings" }}
        />
      ) : null}
      {data.day.status === "none" && !activeId && !startError ? <Skeleton variant="card" count={2} label="Preparing today's questions" /> : null}

      {questions.length ? (
        <ul className="flex flex-col gap-4" aria-label="Today's questions">
          {/* Dismissed questions stay in place (compact), so the feedback row opens right where the user clicked. */}
          {questions.map((q) => (
            <QuestionCard key={q.id} question={q} onChange={update} />
          ))}
        </ul>
      ) : null}

      {!activeId && questions.length > 0 ? (
        <div className="flex flex-col items-start gap-2 rounded-md border border-dashed border-border p-4">
          {data.canGenerateMore ? (
            <>
              <p className="text-[15px]">Want to practise more today?</p>
              <Button variant="secondary" onClick={() => start("/api/feed/more", "more")} loading={busy === "more"} loadingLabel="Asking…">
                Give me more
              </Button>
            </>
          ) : (
            <p className="text-[15px] text-muted">{data.day.extraUsed ? "That's all for today. New questions come tomorrow." : "New questions come tomorrow."}</p>
          )}
          {moreError ? <ErrorAlert error={moreError} context="load" onRetry={moreError.code === "feed_extra_used" ? undefined : () => start("/api/feed/more", "more")} onDismiss={() => setMoreError(null)} compact /> : null}
        </div>
      ) : null}

    </div>
  );
}

function HistoryTab() {
  const { status, data, error, refresh, setData } = useApi("/api/feed/history");
  const [extra, setExtra] = useState({ loading: false, error: null });
  if (status === "loading" && !data) return <Skeleton variant="card" count={3} label="Loading earlier questions" />;
  if (status === "error" && !data) return <ErrorState title="We couldn't load earlier questions" error={error} onRetry={refresh} />;
  const update = (q) => setData((d) => ({ ...d, questions: d.questions.map((x) => (x.id === q.id ? q : x)) }));
  const loadMore = async () => {
    setExtra({ loading: true, error: null });
    try {
      const r = await api(`/api/feed/history?cursor=${encodeURIComponent(data.nextCursor)}`);
      setData((d) => ({ questions: [...d.questions, ...r.questions], nextCursor: r.nextCursor }));
      setExtra({ loading: false, error: null });
    } catch (err) {
      setExtra({ loading: false, error: err });
    }
  };
  if (!data.questions.length) {
    return <EmptyState title="No earlier questions yet" body="Questions from earlier days show here, with what you did with each one." />;
  }
  const days = [];
  for (const q of data.questions) {
    const last = days[days.length - 1];
    if (last?.date === q.localDate) last.items.push(q);
    else days.push({ date: q.localDate, items: [q] });
  }
  return (
    <div className="flex flex-col gap-6">
      {days.map((d) => (
        <section key={d.date} aria-label={d.date}>
          <h2 className="mb-2 text-[15px] font-semibold text-muted">{new Date(`${d.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })}</h2>
          <ul className="flex flex-col gap-3">
            {d.items.map((q) => (
              <QuestionCard key={q.id} question={q} onChange={update} />
            ))}
          </ul>
        </section>
      ))}
      {data.nextCursor ? (
        <Button variant="secondary" onClick={loadMore} loading={extra.loading}>
          Show earlier questions
        </Button>
      ) : null}
      {extra.error ? <ErrorAlert error={extra.error} context="load" onRetry={loadMore} compact /> : null}
    </div>
  );
}

/** The Daily Questions page. */
export default function FeedPage() {
  const [tab, setTab] = useState("today");
  return (
    <div className="mx-auto w-full max-w-[760px]">
      <PageHeader
        title="Daily questions"
        subtitle="Practise one question at a time. Save the ones you answer to your Story Bank."
        actions={
          <>
            <Button variant="secondary" href="/stories/questions/settings">
              Settings
            </Button>
          </>
        }
      />
      <StoriesTabs active="/stories/questions" />
      <Tabs
        ariaLabel="Daily questions"
        idPrefix="feed"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "today", label: "Today" },
          { id: "history", label: "History" },
        ]}
      />
      <div role="tabpanel" id={`feed-panel-${tab}`} aria-labelledby={`feed-${tab}`} className="mt-4">
        {tab === "today" ? <TodayTab /> : <HistoryTab />}
      </div>
    </div>
  );
}
