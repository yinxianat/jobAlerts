"use client";
/**
 * /mall/talk, the Skill Mall's "Daily talk" tab (owner request 2026-12-21). The user's rooms: each one's settings
 * (industry, product, role…) steer a daily group chat where their sample people swap the phrases and stories that
 * worked in interviews. A new talk comes each morning at 6:00 (Pacific) for rooms opened in the last week, or when the
 * room is opened. With no rooms yet, the form to make one shows at once.
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import Button from "@/components/ui/Button.js";
import Icon from "@/components/ui/icons.js";
import { ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import MallTabs from "./MallTabs.js";
import TalkRoomForm from "./TalkRoomForm.js";
import { NoAi, useAiAccess } from "./aiShared.js";

export const TALK_SUBTITLE = "Every day, your sample people talk about the phrases and stories that worked in their interviews. Read it when you have time, and join in.";

function todayLine(room) {
  const t = room.today;
  if (!t) return "Today's talk starts when you open the room.";
  if (t.status === "generating") return "Today's talk is being written…";
  if (t.status === "failed") return "Today's talk didn't finish. Open the room to try again.";
  return `Today: ${t.topic ?? "talk"} · ${t.messages} messages`;
}

export default function TalkListPage() {
  const router = useRouter();
  const { status, data, error, refresh } = useApi("/api/mall/talk");
  const { canAi } = useAiAccess();
  const [adding, setAdding] = useState(false);

  async function create(body) {
    const res = await api("/api/mall/talk", { method: "POST", body, redirectOn401: false });
    router.push(`/mall/talk/${res.room.id}`);
  }

  const rooms = data?.rooms ?? [];
  const showForm = data && (adding || !rooms.length) && rooms.length < data.max;
  return (
    <div className="max-w-[860px]">
      <PageHeader title="Skill Mall" subtitle={TALK_SUBTITLE} />
      <MallTabs current="/mall/talk" />

      {status === "error" && !data ? <ErrorState title="We couldn't load your talk rooms." error={error} onRetry={refresh} /> : null}
      {!data && status !== "error" ? <Skeleton lines={3} height={22} label="Loading your talk rooms" /> : null}

      {data && !canAi ? <NoAi testId="talk-no-ai" /> : null}

      {data && rooms.length ? (
        <section aria-labelledby="talk-rooms-title">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 id="talk-rooms-title" className="text-[18px] font-semibold">
              Your AI chat rooms
            </h2>
            {!adding && rooms.length < data.max ? (
              <Button variant="secondary" icon="plus" onClick={() => setAdding(true)}>
                New chat room
              </Button>
            ) : null}
          </div>
          <ul className="space-y-2" data-testid="talk-rooms">
            {rooms.map((r) => (
              <li key={r.id} className="rounded-md border border-border bg-surface p-3" data-testid="talk-room-row">
                <Link href={`/mall/talk/${r.id}`} className="text-[17px] font-semibold">
                  {r.name}
                </Link>
                <p className="text-[14px] text-muted">{[r.industry, r.product, r.role].filter(Boolean).join(" · ")}</p>
                <p className={`mt-1 text-[14px] ${r.today?.status === "failed" ? "text-warning" : ""}`}>{todayLine(r)}</p>
              </li>
            ))}
          </ul>
          {rooms.length >= data.max ? <p className="mt-2 text-[13px] text-muted">You have {data.max} rooms, the most allowed. Delete one to make another.</p> : null}
        </section>
      ) : null}

      {showForm ? (
        <section className="mt-5" aria-labelledby="talk-new-title">
          <h2 id="talk-new-title" className="text-[18px] font-semibold">
            {rooms.length ? "New chat room" : "Start your first AI chat room"}
          </h2>
          <p className="mb-3 mt-1 text-[15px] text-muted">Tell us what the talk should be about. Your sample people will talk about this field, this product and this kind of job. Fill in what you know; you can change it later.</p>
          <TalkRoomForm submitLabel="Make room and start today's talk" onSubmit={create} onCancel={rooms.length ? () => setAdding(false) : undefined} admin={data.canUseWork ? { hasWork: Boolean(data.hasWork) } : null} showPrivacy />
        </section>
      ) : null}

      {data && data.peopleCount === 0 ? (
        <p className="mt-4 flex items-start gap-2 text-[14px] text-muted" data-testid="talk-no-people">
          <Icon name="info" size={16} className="mt-0.5 flex-none" />
          <span>
            You don&apos;t have sample people yet, so the AI brings guests to the talk.{" "}
            <Link href="/mall/samples">Make sample stories</Link> to hear from your own people.
          </span>
        </p>
      ) : null}
    </div>
  );
}
