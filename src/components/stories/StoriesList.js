"use client";
/**
 * /stories (SB-6): quick capture first (thumb-reachable on phones), then search, status
 * (All / Drafts / Ready), kind (Behavioral / Technical) and tag chips with counts, Export, and
 * the story cards. Filters live in the URL so a refresh keeps them. Every load, pin and
 * export error shows copy plus a recovery action.
 */
import StoriesTabs from "@/components/stories/StoriesTabs.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api, ApiError } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import { describeError } from "#lib/client/errors.js";
import { QUESTION_KINDS, QUESTION_KIND_LABEL, STORY_PROMPT_BY_KEY, STORY_TAGS, isStoryTag } from "#lib/catalog/stories.js";
import { STORY_LIMITS } from "#lib/stories/validate.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextField } from "@/components/ui/Field.js";
import { ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import { Segmented } from "@/components/ui/Tabs.js";
import { useToast } from "@/components/ui/Toast.js";
import QuickCapture from "./QuickCapture.js";
import StoryCard from "./StoryCard.js";
import { ToggleChip } from "./StoryChips.js";

/** Starter prompts for the empty state (fixed, so server and client render the same). */
const STARTERS = ["beyond_needed", "disagreement_teammate", "hardest_bug"].map((k) => STORY_PROMPT_BY_KEY[k]);
const EMPTY_FILTERS = { q: "", kind: "", tag: "", status: "" };

function buildQuery(f, cursor) {
  const p = new URLSearchParams();
  for (const k of ["q", "kind", "tag", "status"]) if (f[k]) p.set(k, f[k]);
  if (cursor) p.set("cursor", cursor);
  return p.toString();
}

async function downloadExport() {
  let res;
  try {
    res = await fetch("/api/stories/export", { credentials: "same-origin", cache: "no-store" });
  } catch {
    throw new ApiError({ code: "offline" });
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError({ code: data?.error || (res.status === 401 ? "unauthenticated" : "server_error"), message: data?.message || "", status: res.status, retryAfter: data?.retryAfter ?? null });
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") || "")?.[1] || "careerplans-stories.txt";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * @param {{initial:{q?:string, kind?:string, tag?:string, status?:string}}} props filter values from the URL
 */
export default function StoriesList({ initial }) {
  const router = useRouter();
  const pathname = usePathname();
  const { toast } = useToast();
  const captureRef = useRef(null);
  const [filters, setFilters] = useState(() => ({
    q: (initial.q || "").slice(0, STORY_LIMITS.search),
    kind: QUESTION_KINDS.includes(initial.kind) ? initial.kind : "",
    tag: isStoryTag(initial.tag) ? initial.tag : "",
    status: initial.status === "DRAFT" || initial.status === "READY" ? initial.status : "",
  }));
  const [search, setSearch] = useState(filters.q);
  // A topic from the coach's "Other stories to write" is a free-text prompt: no catalog key or tag.
  const [prompt, setPrompt] = useState(() => (initial.topic ? { key: null, text: initial.topic, tag: null, kind: null } : null));
  const [extra, setExtra] = useState({ stories: [], cursor: null, loading: false, error: null });
  const [pinBusy, setPinBusy] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(null);
  const query = buildQuery(filters);
  const { status, data, error, refresh, setData } = useApi(`/api/stories${query ? `?${query}` : ""}`);

  // Debounced search box → filters.q.
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === search.trim() ? f : { ...f, q: search.trim() })), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    queueMicrotask(() => setExtra({ stories: [], cursor: null, loading: false, error: null }));
  }, [query, pathname, router]);

  const counts = data?.counts;
  const stories = useMemo(() => [...(data?.stories || []), ...extra.stories], [data, extra.stories]);
  const nextCursor = extra.cursor ?? data?.nextCursor ?? null;
  const filtered = Boolean(filters.q || filters.kind || filters.tag || filters.status);
  const set = (k) => (v) => setFilters((f) => ({ ...f, [k]: v, ...(k === "kind" && f.tag && v && !STORY_TAGS.some((t) => t.key === f.tag && t.group === v) ? { tag: "" } : {}) }));
  const clearFilters = () => {
    setSearch("");
    setFilters(EMPTY_FILTERS);
  };

  async function loadMore() {
    setExtra((x) => ({ ...x, loading: true, error: null }));
    try {
      const res = await api(`/api/stories?${buildQuery(filters, nextCursor)}`);
      setExtra((x) => ({ stories: [...x.stories, ...(res?.stories || [])], cursor: res?.nextCursor || null, loading: false, error: null }));
    } catch (err) {
      setExtra((x) => ({ ...x, loading: false, error: err }));
    }
  }

  const togglePin = useCallback(
    async (story) => {
      setPinBusy(story.id);
      const flip = (s) => (s.id === story.id ? { ...s, pinned: !story.pinned } : s);
      setData((d) => (d ? { ...d, stories: d.stories.map(flip) } : d));
      setExtra((x) => ({ ...x, stories: x.stories.map(flip) }));
      try {
        await api(`/api/stories/${encodeURIComponent(story.id)}`, { method: "PATCH", body: { pinned: !story.pinned } });
        // The order changes, so reload from the first page (no duplicates across pages).
        setExtra({ stories: [], cursor: null, loading: false, error: null });
        refresh();
      } catch (err) {
        const undo = (s) => (s.id === story.id ? { ...s, pinned: story.pinned } : s);
        setData((d) => (d ? { ...d, stories: d.stories.map(undo) } : d));
        setExtra((x) => ({ ...x, stories: x.stories.map(undo) }));
        if (err.code === "not_found") refresh();
        toast({ message: err.code === "not_found" ? "That story was deleted." : `Couldn't ${story.pinned ? "unpin" : "pin"} that story. ${describeError(err, "save").message.replace("{countdown}", "a moment")}`, tone: "danger" });
      } finally {
        setPinBusy(null);
      }
    },
    [refresh, setData, toast]
  );

  async function onExport() {
    setExporting(true);
    setExportError(null);
    try {
      await downloadExport();
    } catch (err) {
      setExportError(err);
    } finally {
      setExporting(false);
    }
  }

  const startWith = (p) => {
    setPrompt(p);
    captureRef.current?.focus();
  };

  const tagChoices = STORY_TAGS.filter((t) => (filters.kind ? t.group === filters.kind : (counts?.byTag?.[t.key] ?? 0) > 0 || t.key === filters.tag));
  const hasStories = (counts?.total ?? 0) > 0;

  return (
    <div className="max-w-[860px]">
      <PageHeader title="Your work stories" subtitle="Write down moments while you remember them. Shape them for interviews later." />
      <StoriesTabs active="/stories" />
      <QuickCapture ref={captureRef} prompt={prompt} onPromptChange={setPrompt} onSaved={() => refresh()} />

      {hasStories || filtered ? (
        <section aria-label="Find stories" className="mt-6 space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <TextField
              label="Search your stories"
              hideLabel
              type="search"
              placeholder="Search your stories"
              value={search}
              maxLength={STORY_LIMITS.search}
              onChange={(e) => setSearch(e.target.value)}
              className="min-w-0 flex-1"
            />
            <Button variant="secondary" onClick={onExport} loading={exporting} loadingLabel="Exporting…" disabled={!hasStories}>
              Export
            </Button>
          </div>
          {exportError ? <ErrorAlert error={exportError} onRetry={onExport} onDismiss={() => setExportError(null)} compact title="We couldn't export your stories." /> : null}
          <div className="flex flex-wrap gap-2">
            <Segmented
              ariaLabel="Status"
              className="[&>button]:min-h-[44px]"
              value={filters.status}
              onChange={set("status")}
              options={[
                { value: "", label: `All${counts ? ` ${counts.total}` : ""}` },
                { value: "DRAFT", label: `Drafts${counts ? ` ${counts.draft}` : ""}` },
                { value: "READY", label: `Ready${counts ? ` ${counts.ready}` : ""}` },
              ]}
            />
            <Segmented
              ariaLabel="Question kind"
              className="[&>button]:min-h-[44px]"
              value={filters.kind}
              onChange={set("kind")}
              options={[
                { value: "", label: "All kinds" },
                ...QUESTION_KINDS.map((k) => ({ value: k, label: `${QUESTION_KIND_LABEL[k]}${counts ? ` ${counts.byKind[k] ?? 0}` : ""}` })),
              ]}
            />
          </div>
          {tagChoices.length ? (
            <div role="group" aria-label="Filter by tag" className="scroll-x -mx-4 flex gap-2 px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
              {tagChoices.map((t) => (
                <span key={t.key} className="flex-none">
                  <ToggleChip pressed={filters.tag === t.key} title={t.hint} count={counts?.byTag?.[t.key] ?? 0} onClick={() => set("tag")(filters.tag === t.key ? "" : t.key)}>
                    {t.label}
                  </ToggleChip>
                </span>
              ))}
            </div>
          ) : null}
          {filtered ? (
            <Button variant="text" onClick={clearFilters}>
              Clear filters
            </Button>
          ) : null}
        </section>
      ) : null}

      <div className="mt-5" aria-live="polite" aria-busy={status === "loading"}>
        {status === "error" && data ? <ErrorAlert error={error} onRetry={refresh} compact className="mb-3" /> : null}
        {status === "loading" && !data ? (
          <Skeleton variant="card" count={3} label="Loading your stories" />
        ) : !data ? (
          <ErrorState title="We couldn't load your stories." error={error} onRetry={refresh} />
        ) : !hasStories && !filtered ? (
          <div className="rounded-md border border-dashed border-border px-4 py-6" data-testid="stories-empty">
            <p className="text-[17px] font-semibold">No stories yet. Start with one of these:</p>
            <ul className="mt-3 flex flex-col gap-2">
              {STARTERS.map((p) => (
                <li key={p.key}>
                  <Button variant="secondary" fullWidth className="justify-start text-left" onClick={() => startWith(p)}>
                    {p.text}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : stories.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-[17px] font-semibold">No stories match these filters.</p>
            <div className="mt-3">
              <Button variant="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            </div>
          </div>
        ) : (
          <>
            <h2 className="sr-only">Stories</h2>
            <ul className="flex flex-col gap-3">
              {stories.map((s) => (
                <StoryCard key={s.id} story={s} onTogglePin={togglePin} pinBusy={pinBusy === s.id} />
              ))}
            </ul>
            {extra.error ? <ErrorAlert error={extra.error} onRetry={loadMore} className="mt-3" /> : null}
            {nextCursor ? (
              <div className="mt-4 flex justify-center">
                <Button variant="secondary" onClick={loadMore} loading={extra.loading} loadingLabel="Loading…">
                  Show more
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
