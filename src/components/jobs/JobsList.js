"use client";
/**
 * Jobs list (UX §8.1, Brief v1 change 41): tabs with counts, filters (a
 * collapsible panel on phones), sort, "Show hidden matches", Save/Dismiss
 * quick actions with an undo toast, and cursor paging. Filter state lives
 * in the URL so a refresh or a shared link keeps it.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { useApi, useNow } from "#lib/client/hooks.js";
import { JOB_TABS, JOB_TAB_EMPTY, ROLE_FAMILIES, SECTOR_LABEL, PENSION_LABEL } from "#lib/client/status.js";
import Tabs from "@/components/ui/Tabs.js";
import Button, { IconButton } from "@/components/ui/Button.js";
import { SelectField, Toggle } from "@/components/ui/Field.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { Badge, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import JobRow from "./JobRow.js";

const FILTER_KEYS = ["company", "sector", "pension", "workplace", "family", "posted", "sort", "hidden"];

const opts = (pairs, any = "Any") => [{ value: "", label: any }, ...pairs.map(([value, label]) => ({ value, label }))];
const SECTOR_OPTS = opts(Object.entries(SECTOR_LABEL).filter(([k]) => k !== "UNKNOWN"));
const PENSION_OPTS = opts([["DEFINED_BENEFIT", "Pension"], ["HYBRID", PENSION_LABEL.HYBRID], ["NONE", PENSION_LABEL.NONE]]);
const WORKPLACE_OPTS = opts([["REMOTE", "Remote"], ["HYBRID", "Hybrid"], ["ONSITE", "On-site"]]);
const FAMILY_OPTS = opts(ROLE_FAMILIES.map((f) => [f.value, f.label]));
const POSTED_OPTS = opts([["1", "Last 24 hours"], ["3", "Last 3 days"], ["7", "Last 7 days"], ["14", "Last 14 days"], ["30", "Last 30 days"]]);
/**
 * Sort options. "" is the server's default (R2-8, R2-10): New → strong
 * matches first, then possible, each newest first; the tracker tabs → the
 * latest status change first.
 */
function sortOptions(tab) {
  return [
    { value: "", label: tab === "new" ? "Strong first, newest" : "Last update" },
    { value: "newest", label: "Newest posting" },
    { value: "score", label: "Best match" },
    { value: "company", label: "Company" },
  ];
}

function buildQuery(tab, filters, cursor) {
  const q = new URLSearchParams({ tab });
  for (const k of FILTER_KEYS) if (filters[k]) q.set(k, filters[k]);
  if (cursor) q.set("cursor", cursor);
  return q.toString();
}

/**
 * @param {{initial:Object<string,string>}} props values from the URL
 */
export default function JobsList({ initial }) {
  const router = useRouter();
  const pathname = usePathname();
  const now = useNow();
  const { toast } = useToast();
  const [tab, setTab] = useState(JOB_TABS.some((t) => t.id === initial.tab) ? initial.tab : "new");
  const [filters, setFilters] = useState(() => Object.fromEntries(FILTER_KEYS.map((k) => [k, initial[k] || ""])));
  const [showFilters, setShowFilters] = useState(false);
  const [extra, setExtra] = useState({ jobs: [], cursor: null, loading: false, error: null });
  const [removed, setRemoved] = useState(() => new Set());
  const query = buildQuery(tab, filters);
  const { status, data, error, refresh } = useApi(`/api/jobs?${query}`);
  const companies = useApi("/api/companies?filter=all");

  useEffect(() => {
    router.replace(`${pathname}?${query}`, { scroll: false });
    queueMicrotask(() => {
      setExtra({ jobs: [], cursor: null, loading: false, error: null });
      setRemoved(new Set());
    });
  }, [query, pathname, router]);

  const setFilter = (k) => (v) => setFilters((f) => ({ ...f, [k]: v }));
  const activeFilters = FILTER_KEYS.filter((k) => k !== "sort" && filters[k]).length;
  const counts = data?.counts || {};
  const jobs = useMemo(() => [...(data?.jobs || []), ...extra.jobs].filter((j) => !removed.has(j.id)), [data, extra.jobs, removed]);
  const nextCursor = extra.cursor ?? data?.nextCursor ?? null;

  async function loadMore() {
    setExtra((x) => ({ ...x, loading: true, error: null }));
    try {
      const res = await api(`/api/jobs?${buildQuery(tab, filters, nextCursor)}`);
      setExtra((x) => ({ jobs: [...x.jobs, ...(res?.jobs || [])], cursor: res?.nextCursor || null, loading: false, error: null }));
    } catch (err) {
      setExtra((x) => ({ ...x, loading: false, error: err }));
    }
  }

  const setStatus = useCallback(
    async (match, statusValue) => {
      const before = match.status;
      setRemoved((s) => new Set(s).add(match.id));
      try {
        await api(`/api/jobs/${encodeURIComponent(match.id)}`, { method: "PATCH", body: { status: statusValue } });
        toast({
          message: statusValue === "DISMISSED" ? "Dismissed." : "Saved.",
          action: {
            label: "Undo",
            onClick: async () => {
              // R2-9: the API accepts NEW/SEEN as an explicit undo. A failed undo is never silent.
              try {
                await api(`/api/jobs/${encodeURIComponent(match.id)}`, { method: "PATCH", body: { status: before } });
              } catch (err) {
                toast({ message: err?.code === "offline" ? "You're offline. Changes won't save until you reconnect." : "Couldn't undo that. Open the job to change its status.", tone: "danger" });
              } finally {
                setRemoved((s) => {
                  const n = new Set(s);
                  n.delete(match.id);
                  return n;
                });
                refresh();
              }
            },
          },
        });
      } catch (err) {
        setRemoved((s) => {
          const n = new Set(s);
          n.delete(match.id);
          return n;
        });
        toast({ message: err.code === "offline" ? "You're offline. Changes won't save until you reconnect." : "Couldn't update that job. Try again.", tone: "danger" });
      }
    },
    [toast, refresh]
  );

  const tabs = JOB_TABS.map((t) => ({ ...t, badge: Number.isFinite(counts[t.id]) ? <Badge tone="muted">{counts[t.id]}</Badge> : null }));
  const companyOpts = [{ value: "", label: "Any company" }, ...((companies.data?.companies || []).map((c) => ({ value: c.id, label: c.displayName || c.name })))];

  const filterPanel = (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <SelectField label="Company" options={companyOpts} value={filters.company} onChange={(e) => setFilter("company")(e.target.value)} />
      <SelectField label="Sector" options={SECTOR_OPTS} value={filters.sector} onChange={(e) => setFilter("sector")(e.target.value)} />
      <SelectField label="Pension" options={PENSION_OPTS} value={filters.pension} onChange={(e) => setFilter("pension")(e.target.value)} />
      <SelectField label="Workplace" options={WORKPLACE_OPTS} value={filters.workplace} onChange={(e) => setFilter("workplace")(e.target.value)} />
      <SelectField label="Role family" options={FAMILY_OPTS} value={filters.family} onChange={(e) => setFilter("family")(e.target.value)} />
      <SelectField label="Posted within" options={POSTED_OPTS} value={filters.posted} onChange={(e) => setFilter("posted")(e.target.value)} />
      <div className="flex items-end">
        <Toggle label="Show hidden matches" checked={filters.hidden === "1"} onChange={(v) => setFilter("hidden")(v ? "1" : "")} className="w-full" />
      </div>
      {activeFilters ? (
        <div className="flex items-end">
          <Button variant="text" onClick={() => setFilters((f) => ({ ...Object.fromEntries(FILTER_KEYS.map((k) => [k, ""])), sort: f.sort }))}>
            Clear filters
          </Button>
        </div>
      ) : null}
    </div>
  );

  return (
    <div>
      <PageHeader title="Jobs" />
      <Tabs tabs={tabs} value={tab} onChange={setTab} ariaLabel="Job lists" idPrefix="jobs" />
      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <Button variant="secondary" icon="filter" onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters} aria-controls="job-filters" className="lg:hidden">
          Filters{activeFilters ? ` (${activeFilters})` : ""}
        </Button>
        <SelectField label="Sort" options={sortOptions(tab)} value={filters.sort || ""} onChange={(e) => setFilter("sort")(e.target.value)} className="w-[200px]" />
      </div>
      <div id="job-filters" className={`${showFilters ? "block" : "hidden"} mt-4 rounded-md border border-border bg-surface p-4 lg:block`}>
        {filterPanel}
      </div>

      <div role="tabpanel" id={`jobs-panel-${tab}`} aria-labelledby={`jobs-${tab}`} className="mt-4">
        {status === "error" && data ? <ErrorAlert error={error} onRetry={refresh} compact className="mb-3" /> : null}
        {status === "loading" && !data ? (
          <Skeleton variant="row" count={5} />
        ) : !data ? (
          <ErrorState title="We couldn't load your jobs." error={error} onRetry={refresh} />
        ) : jobs.length === 0 ? (
          <EmptyState icon="briefcase" title={activeFilters ? "No jobs match these filters." : JOB_TAB_EMPTY[tab]} action={activeFilters ? { label: "Clear filters", onClick: () => setFilters((f) => ({ ...Object.fromEntries(FILTER_KEYS.map((k) => [k, ""])), sort: f.sort })) } : tab === "new" ? { label: "Go to Today", href: "/today" } : undefined} />
        ) : (
          <>
            <ul className="divide-y divide-border rounded-md border border-border bg-surface px-4 shadow-1">
              {jobs.map((m) => (
                <JobRow
                  key={m.id}
                  match={m}
                  now={now}
                  showCompany
                  showStatus={tab !== "new"}
                  tab={tab}
                  actions={
                    tab === "new" ? (
                      <span className="flex gap-0 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
                        <IconButton icon="star" label={`Save ${m.posting?.title || "job"}`} onClick={() => setStatus(m, "SAVED")} />
                        <IconButton icon="x" label={`Dismiss ${m.posting?.title || "job"}`} onClick={() => setStatus(m, "DISMISSED")} />
                      </span>
                    ) : null
                  }
                />
              ))}
            </ul>
            {extra.error ? <ErrorAlert error={extra.error} onRetry={loadMore} className="mt-3" /> : null}
            {nextCursor ? (
              <div className="mt-4 flex justify-center">
                <Button variant="secondary" onClick={loadMore} loading={extra.loading}>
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
