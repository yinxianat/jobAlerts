"use client";
/**
 * Companies list (UX §9.1, phase-1 parts): cards with sector and pension
 * chips, hiring-page count, open matches, worst source status and the
 * ★ Target toggle. Filter All · Targets · Needs attention, sector, search.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import { SECTOR_LABEL, PENSION_LABEL } from "#lib/client/status.js";
import Tabs from "@/components/ui/Tabs.js";
import Button from "@/components/ui/Button.js";
import { SelectField, TextField } from "@/components/ui/Field.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { Badge, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import { SourceStatusChip } from "@/components/Chips.js";
import Icon from "@/components/ui/icons.js";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "targets", label: "Targets" },
  { id: "attention", label: "Needs attention" },
];
const SECTOR_OPTS = [{ value: "", label: "Any sector" }, ...Object.entries(SECTOR_LABEL).filter(([k]) => k !== "UNKNOWN").map(([value, label]) => ({ value, label }))];

/**
 * ★ Target toggle (PATCH /api/companies/:id/watch {isTarget}).
 * @param {{companyId:string, isTarget:boolean, name:string, onChange?:(v:boolean) => void, withLabel?:boolean}} props
 */
export function TargetToggle({ companyId, isTarget, name, onChange, withLabel = false }) {
  const [on, setOn] = useState(isTarget);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  async function flip() {
    const next = !on;
    setOn(next);
    setBusy(true);
    try {
      await api(`/api/companies/${encodeURIComponent(companyId)}/watch`, { method: "PATCH", body: { isTarget: next } });
      onChange?.(next);
    } catch {
      setOn(!next);
      toast({ message: "Couldn't change the target. Try again.", tone: "danger" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={withLabel ? undefined : on ? `${name} is a target. Remove target` : `Mark ${name} as a target`}
      onClick={flip}
      disabled={busy}
      className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-md px-2 font-semibold ${on ? "text-warning" : "text-muted"} hover:bg-surface-2`}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round">
        <path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z" />
      </svg>
      {withLabel ? <span className="text-text">{on ? "Target" : "Mark as target"}</span> : null}
    </button>
  );
}

export default function CompaniesList() {
  const [filter, setFilter] = useState("all");
  const [sector, setSector] = useState("");
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const qs = new URLSearchParams({ filter, ...(sector ? { sector } : {}), ...(debounced ? { q: debounced.slice(0, 120) } : {}) });
  const { status, data, error, refresh } = useApi(`/api/companies?${qs}`);
  const list = Array.isArray(data?.companies) ? data.companies : [];
  const narrowed = filter !== "all" || sector || debounced;

  return (
    <div>
      <PageHeader
        title="Companies"
        actions={
          <Button href="/companies/new" icon="plus">
            Add a company
          </Button>
        }
      />
      <Tabs tabs={FILTERS} value={filter} onChange={setFilter} ariaLabel="Company filter" idPrefix="co" />
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_220px]">
        <TextField label="Search companies" hideLabel placeholder="Search companies" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
        <SelectField label="Sector" hideLabel options={SECTOR_OPTS} value={sector} onChange={(e) => setSector(e.target.value)} />
      </div>
      <div role="tabpanel" id={`co-panel-${filter}`} aria-labelledby={`co-${filter}`} className="mt-4">
        {status === "error" && data ? <ErrorAlert error={error} onRetry={refresh} compact className="mb-3" /> : null}
        {status === "loading" && !data ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <Skeleton variant="card" count={3} />
          </div>
        ) : !data ? (
          <ErrorState title="We couldn't load your companies." error={error} onRetry={refresh} />
        ) : list.length === 0 ? (
          narrowed ? (
            <EmptyState icon="search" title="No companies match." body="Try another filter or search." />
          ) : (
            <EmptyState icon="building" title="You're not watching any companies yet." action={{ label: "Add a company", href: "/companies/new" }} />
          )
        ) : (
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {list.map((c) => {
              const name = c.displayName || c.name || "Company";
              return (
                <li key={c.id} className="relative flex flex-col rounded-md border border-border bg-surface p-4 shadow-1 hover:border-accent/50">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/companies/${encodeURIComponent(c.id)}`} className="min-w-0 text-[18px] font-semibold text-text break-anywhere">
                      {name}
                    </Link>
                    <TargetToggle companyId={c.id} isTarget={Boolean(c.isTarget)} name={name} />
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {c.sector && c.sector !== "UNKNOWN" ? <Badge>{SECTOR_LABEL[c.sector] || c.sector}</Badge> : null}
                    {c.pension && c.pension !== "UNKNOWN" ? <Badge tone={c.pension === "DEFINED_BENEFIT" ? "success" : "neutral"}>{PENSION_LABEL[c.pension]}</Badge> : null}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px] text-muted">
                    <span>
                      {c.sourceCount ?? 0} {c.sourceCount === 1 ? "hiring page" : "hiring pages"}
                    </span>
                    <span>
                      {c.openMatches ?? 0} open {c.openMatches === 1 ? "match" : "matches"}
                    </span>
                    {c.worstStatus || c.needsAttention ? <SourceStatusChip status={c.needsAttention && (!c.worstStatus || c.worstStatus === "OK" || c.worstStatus === "PENDING") ? "COULDNT_CHECK" : c.worstStatus} /> : null}
                  </div>
                  <Link href={`/companies/${encodeURIComponent(c.id)}`} className="mt-3 inline-flex min-h-[44px] items-center gap-1 self-start font-semibold">
                    Open <Icon name="chevronRight" size={16} />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
