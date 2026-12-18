"use client";
/**
 * /mall/prep, the Skill Mall's "Job prep" tab (owner request 2026-12-18). One box for the job description and
 * anything the user knows about the company, team or interviews: typed, pasted or spoken. "Make interview prep"
 * starts a background job and opens the prep's page, where the questions and the sample candidates appear. Below:
 * the user's saved preps, newest first, each with Delete.
 */
import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextArea } from "@/components/ui/Field.js";
import { ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import VoiceInput from "@/components/stories/VoiceInput.js";
import MallTabs from "./MallTabs.js";
import { NoAi, joinSpoken, useAiAccess } from "./aiShared.js";

const TEXT_MIN = 80;
const TEXT_MAX = 15_000;

function statusLine(p) {
  if (p.status === "generating") return "Writing…";
  if (p.status === "failed") return "Couldn't finish. Open it to try again.";
  return `${p.questions} questions · ${p.candidates} candidates`;
}

function PrepRow({ prep, onDeleted }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/mall/prep/${prep.id}`, { method: "DELETE", redirectOn401: false });
      onDeleted(prep.id);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  return (
    <li className="rounded-md border border-border bg-surface p-3" data-testid="prep-row">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/mall/prep/${prep.id}`} className="min-w-0 font-semibold">
          {prep.title}
        </Link>
        {confirming ? (
          <span className="inline-flex items-center gap-1" role="group" aria-label={`Delete ${prep.title}?`}>
            <span className="text-[14px]">Delete this prep?</span>
            <Button variant="danger-text" onClick={remove} loading={busy} loadingLabel="Deleting…">
              Delete
            </Button>
            <Button variant="text" onClick={() => setConfirming(false)} disabled={busy}>
              Keep
            </Button>
          </span>
        ) : (
          <Button variant="text" icon="trash" onClick={() => setConfirming(true)} aria-label={`Delete ${prep.title}`}>
            Delete
          </Button>
        )}
      </div>
      <p className={`text-[14px] ${prep.status === "failed" ? "text-warning" : "text-muted"}`}>
        {new Date(prep.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · {statusLine(prep)}
      </p>
      {error ? <ErrorAlert error={error} onRetry={remove} onDismiss={() => setError(null)} compact className="mt-2" /> : null}
    </li>
  );
}

export default function PrepListPage() {
  const router = useRouter();
  const { status, data, error, refresh, setData } = useApi("/api/mall/prep");
  const { canAi } = useAiAccess();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [askError, setAskError] = useState(null);
  const textRef = useRef(null);
  const n = text.trim().length;
  const tooLong = n > TEXT_MAX;

  async function start(e) {
    e?.preventDefault?.();
    if (tooLong) return;
    if (n < TEXT_MIN) {
      setAskError({ field: true });
      textRef.current?.focus();
      return;
    }
    setBusy(true);
    setAskError(null);
    try {
      const res = await api("/api/mall/prep", { method: "POST", body: { text }, redirectOn401: false });
      router.push(`/mall/prep/${res.prep.id}`);
    } catch (err) {
      setAskError({ error: err });
      setBusy(false);
    }
  }

  const preps = data?.preps ?? [];
  return (
    <div className="max-w-[860px]">
      <PageHeader title="Skill Mall" subtitle="Paste a job you want. See the questions they will likely ask, and how strong candidates would answer them." />
      <MallTabs current="/mall/prep" />

      <form onSubmit={start} className="rounded-md border border-border bg-surface p-4" data-testid="prep-form" noValidate>
        <TextArea
          ref={textRef}
          label="Job description and company details"
          placeholder="Paste the job post here. Then add what you know: the company and its product, the team, the interview steps, anything a recruiter told you."
          helper="Everything goes in this one box. You can paste, type or speak."
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (askError?.field) setAskError(null);
          }}
          minHeight={200}
          error={
            tooLong
              ? `That's too long. Keep it under ${TEXT_MAX.toLocaleString("en-US")} characters.`
              : askError?.field
                ? "Paste the whole job description: what the job is, what it needs, and the company. A few lines at least."
                : undefined
          }
          counter={{ text: `${n.toLocaleString("en-US")}/${TEXT_MAX.toLocaleString("en-US")}`, over: tooLong }}
        />
        <VoiceInput label="Speak the details" addLabel="Add to job details" showPrivacy onAppend={(t) => setText((x) => joinSpoken(x, t))} onTypeInstead={() => textRef.current?.focus()} />
        {canAi ? (
          <Button type="submit" className="mt-3" loading={busy} loadingLabel="Starting…" disabled={tooLong}>
            Make interview prep
          </Button>
        ) : (
          <NoAi testId="prep-no-ai" />
        )}
        <p className="mt-2 text-[13px] text-muted">The AI reads the job, writes the questions to expect, then writes 3 made-up candidates who would do well, with their answers. It takes a minute or two.</p>
        {askError?.error ? <ErrorAlert error={askError.error} onRetry={start} onDismiss={() => setAskError(null)} compact className="mt-3" /> : null}
      </form>

      <section className="mt-6" aria-labelledby="prep-list-title">
        <h2 id="prep-list-title" className="mb-2 text-[18px] font-semibold">
          Your job preps
        </h2>
        {status === "error" && !data ? <ErrorState title="We couldn't load your job preps." error={error} onRetry={refresh} /> : null}
        {!data && status !== "error" ? <Skeleton lines={3} height={22} label="Loading your job preps" /> : null}
        {data && !preps.length ? (
          <p className="text-[15px] text-muted" data-testid="prep-empty">
            No job preps yet. Paste a job above to make your first one.
          </p>
        ) : null}
        {preps.length ? (
          <ul className="space-y-2" data-testid="prep-list">
            {preps.map((p) => (
              <PrepRow key={p.id} prep={p} onDeleted={(id) => setData((d) => ({ ...d, preps: d.preps.filter((x) => x.id !== id) }))} />
            ))}
          </ul>
        ) : null}
        {data && preps.length >= data.max ? <p className="mt-2 text-[13px] text-muted">You have {data.max} preps saved, the most allowed. Delete one to make another.</p> : null}
      </section>
    </div>
  );
}
