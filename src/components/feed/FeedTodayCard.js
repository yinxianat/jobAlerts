"use client";
/**
 * Compact Today card (DQ-1): "Today's questions: 3 new · [Open]". Reads GET /api/feed only (never writes;
 * the feed page starts the day's batch). The orchestrator places it on Today.
 */
import { useApi } from "#lib/client/hooks.js";
import Button from "@/components/ui/Button.js";
import { Card } from "@/components/ui/Misc.js";

function line(data) {
  const fresh = data.questions.filter((q) => q.status === "NEW").length;
  const s = data.day.status;
  if (s === "paused") return "Daily questions are paused.";
  if (s === "none") return "Today's questions are ready to prepare.";
  if (s === "generating") return "Preparing today's questions…";
  if (fresh > 0) return `Today's questions: ${fresh} new`;
  return data.questions.length ? "Today's questions: all done" : "Today's questions";
}

/** Today card for the Daily Questions feed. */
export default function FeedTodayCard() {
  const { status, data, refresh } = useApi("/api/feed");
  if (status === "loading" && !data) return null;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3" data-testid="feed-today-card">
      {status === "error" && !data ? (
        <>
          <p className="text-[15px]">We couldn&apos;t load today&apos;s questions.</p>
          <Button variant="secondary" onClick={refresh}>
            Try again
          </Button>
        </>
      ) : (
        <>
          <p className="min-w-0 text-[15px] font-semibold">{line(data)}</p>
          <Button variant="secondary" href="/stories/questions">
            Open
          </Button>
        </>
      )}
    </Card>
  );
}
