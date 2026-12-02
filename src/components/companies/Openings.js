"use client";
/**
 * Company → Openings (UX §9.3): every current posting at this company, not
 * only matches, with "Show only my matches" and a text filter.
 * GET /api/companies/:id/postings?mine=1&cursor= → {postings, nextCursor}.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { api } from "#lib/client/api.js";
import { useApi, useNow } from "#lib/client/hooks.js";
import { shortAge, safeHref } from "#lib/client/format.js";
import Button from "@/components/ui/Button.js";
import { TextField, Toggle } from "@/components/ui/Field.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/Misc.js";
import Icon from "@/components/ui/icons.js";
import { JobStatusChip } from "@/components/Chips.js";
import { placeLine } from "@/components/jobs/JobRow.js";

/** @param {{companyId:string}} props */
export default function Openings({ companyId }) {
  const [mine, setMine] = useState(false);
  const [text, setText] = useState("");
  const [more, setMore] = useState({ items: [], cursor: undefined, loading: false, error: null });
  const now = useNow();
  const path = `/api/companies/${encodeURIComponent(companyId)}/postings${mine ? "?mine=1" : ""}`;
  const { status, data, error, refresh } = useApi(path);
  const cursor = more.cursor === undefined ? data?.nextCursor : more.cursor;

  const items = useMemo(() => {
    const all = [...(data?.postings || []), ...more.items];
    const t = text.trim().toLowerCase();
    return t ? all.filter((p) => `${p.title || ""} ${p.locationText || ""}`.toLowerCase().includes(t)) : all;
  }, [data, more.items, text]);

  async function loadMore() {
    setMore((m) => ({ ...m, loading: true, error: null }));
    try {
      const sep = path.includes("?") ? "&" : "?";
      const res = await api(`${path}${sep}cursor=${encodeURIComponent(cursor)}`);
      setMore((m) => ({ items: [...m.items, ...(res?.postings || [])], cursor: res?.nextCursor || null, loading: false, error: null }));
    } catch (err) {
      setMore((m) => ({ ...m, loading: false, error: err }));
    }
  }

  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <TextField label="Filter openings" hideLabel placeholder="Filter by title or location" type="search" value={text} onChange={(e) => setText(e.target.value)} />
        <Toggle
          label="Show only my matches"
          checked={mine}
          onChange={(v) => {
            setMine(v);
            setMore({ items: [], cursor: undefined, loading: false, error: null });
          }}
        />
      </div>
      <div className="mt-4">
        {status === "loading" && !data ? (
          <Skeleton variant="row" count={4} />
        ) : !data ? (
          <ErrorState title="We couldn't load the openings." error={error} onRetry={refresh} />
        ) : items.length === 0 ? (
          <EmptyState icon="briefcase" title={mine ? "None of the current openings match your profile." : "No open roles right now. We'll keep checking."} />
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border bg-surface px-4 shadow-1">
            {items.map((p) => {
              const href = safeHref(p.url);
              const matchId = p.match?.id || p.matchId;
              return (
                <li key={p.id} className="flex items-start gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold break-anywhere">
                      {matchId ? <Link href={`/jobs/${encodeURIComponent(matchId)}`}>{p.title}</Link> : p.title}
                      {p.match?.status ? (
                        <span className="ml-2">
                          <JobStatusChip status={p.match.status} />
                        </span>
                      ) : null}
                    </p>
                    <p className="text-[15px] text-muted break-anywhere">{[placeLine(p), shortAge(p.postedAt || p.firstSeenAt, now) && `posted ${shortAge(p.postedAt || p.firstSeenAt, now)}`].filter(Boolean).join(" · ")}</p>
                  </div>
                  {Number.isFinite(p.match?.score) ? <span className="font-semibold tabular">{p.match.score}</span> : null}
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer nofollow" aria-label={`Open posting for ${p.title} (new tab)`} className="inline-flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-surface-2">
                      <Icon name="external" size={18} />
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {more.error ? <ErrorAlert error={more.error} onRetry={loadMore} className="mt-3" /> : null}
        {cursor ? (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" onClick={loadMore} loading={more.loading}>
              Show more
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
