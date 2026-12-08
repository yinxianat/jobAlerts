"use client";
/**
 * Companies → Add → "Search by name" (UX §9.2, Brief P2-5, F1). Name + optional city and
 * state → POST /api/companies/search → WorkProgress ("usually under a minute", "taking
 * longer" at 90 s) → candidate cards. Only verified hiring pages can be picked; the rest
 * are greyed with the reason. [Add] posts the picked pages' `probeWorkItemIds` (1..5) to
 * POST /api/companies. A $0 account sees research_unavailable and can still paste a link.
 *
 * Rendering (V1-27): every model string is React text (`pre-line`), never HTML, markdown
 * or linkify. Links come only from the API's verified URL fields through `safeHref`, show
 * their host and use rel="noopener noreferrer nofollow". No images or favicons.
 */
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { describeError } from "#lib/client/errors.js";
import { US_STATES } from "#lib/catalog/locations.js";
import { candidateView, researchStageLine, selectedProbeIds, RESEARCH_EXPECTED_TEXT, RESEARCH_SLOW_MS, verifiedLink } from "#lib/client/research.js";
import { TextField, SelectField } from "@/components/ui/Field.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { Badge } from "@/components/ui/Misc.js";
import Icon from "@/components/ui/icons.js";
import WorkProgress from "@/components/WorkProgress.js";
import { ProvenanceChip } from "@/components/Chips.js";
import { useUser } from "@/components/app/UserContext.js";

const STATE_OPTIONS = [{ value: "", label: "Any state" }, ...Object.entries(US_STATES).map(([code, name]) => ({ value: code, label: `${name} (${code})` }))];

/** A host link from a verified URL (visible text = host). */
export function HostLink({ link, className = "" }) {
  if (!link) return null;
  return (
    <a href={link.href} target="_blank" rel="noopener noreferrer nofollow" className={`break-anywhere ${className}`}>
      {link.host} ↗<span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/**
 * One hiring page's facts line: platform · host · roles, sample titles, name warning.
 * @param {{page:ReturnType<typeof import("#lib/client/research.js").pageView>}} props
 */
export function PageFacts({ page }) {
  return (
    <div className="min-w-0">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {page.verified ? <Icon name="check" size={18} className="text-success" /> : null}
        {page.platform ? <span className="font-semibold">{page.platform}</span> : null}
        {page.link ? <HostLink link={page.link} /> : page.host ? <span className="break-anywhere">{page.host}</span> : null}
        {page.countText ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="tabular">{page.countText}</span>
          </>
        ) : null}
        {page.provenance ? <ProvenanceChip kind={page.provenance} /> : null}
      </p>
      {page.sampleTitles.length ? <p className="text-[14px] text-muted break-anywhere">e.g. {page.sampleTitles.join(", ")}</p> : null}
      {page.nameMismatch ? (
        <p className="mt-1 flex items-start gap-1 text-[14px] text-warning">
          <Icon name="warning" size={16} className="mt-0.5 flex-none" />
          <span className="break-anywhere">
            This page is titled &ldquo;{page.nameMismatch}&rdquo;. Check it&apos;s the right employer.
          </span>
        </p>
      ) : null}
    </div>
  );
}

/**
 * @param {{candidate:ReturnType<typeof candidateView>, onAdded:(res:any) => void, onPaste:() => void}} props
 */
function CandidateCard({ candidate: c, onAdded, onPaste }) {
  const router = useRouter();
  const [selected, setSelected] = useState(() => new Set(c.selectable.map((p) => p.probeWorkItemId)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [existing, setExisting] = useState(null);
  const ids = selectedProbeIds(c, selected);
  const greyed = c.pages.filter((p) => !p.verified);
  const watchedId = c.watching ? c.existingCompanyId : existing;
  const titleId = `cand-${c.key}`;

  function toggle(id) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function add() {
    if (!ids.length) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api("/api/companies", { method: "POST", body: { probeWorkItemIds: ids } });
      onAdded(res);
    } catch (err) {
      if (err.code === "already_watching" && err.data?.companyId) setExisting(err.data.companyId);
      else setError(err);
    } finally {
      setBusy(false);
    }
  }

  const meta = [c.place, c.sector, c.agency].filter(Boolean);
  return (
    <li className={`rounded-md border border-border p-4 shadow-1 ${c.selectable.length ? "bg-surface" : "bg-surface-2"}`} aria-labelledby={titleId}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={titleId} className="text-[18px] font-semibold break-anywhere">
            {c.name}
          </h3>
          {meta.length ? <p className="text-[15px] text-muted break-anywhere">{meta.join(" · ")}</p> : null}
          {c.website ? (
            <p className="text-[14px]">
              Website: <HostLink link={c.website} />
            </p>
          ) : null}
        </div>
        <ProvenanceChip kind="ai_judgment" />
      </div>
      {c.whyThisOne ? (
        <p className="mt-2 text-[15px]">
          <span className="font-semibold">Why this one: </span>
          <span className="pre-line break-anywhere">{c.whyThisOne}</span>
        </p>
      ) : null}

      {watchedId ? (
        <Alert tone="info" className="mt-3" action={{ label: "Open", href: `/companies/${encodeURIComponent(watchedId)}` }}>
          You&apos;re already watching this.
        </Alert>
      ) : null}

      {c.selectable.length ? (
        <fieldset className="mt-3">
          <legend className="text-[14px] font-semibold">Hiring pages we checked</legend>
          <ul className="mt-1 space-y-2">
            {c.selectable.map((p) => (
              <li key={p.probeWorkItemId} className="flex items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1 h-5 w-5 flex-none accent-[var(--accent)]"
                  id={`pick-${p.probeWorkItemId}`}
                  checked={selected.has(p.probeWorkItemId)}
                  onChange={() => toggle(p.probeWorkItemId)}
                  disabled={Boolean(watchedId)}
                  aria-label={`Add ${p.platform || "hiring page"} ${p.host}`}
                />
                <PageFacts page={p} />
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}

      {greyed.length ? (
        <ul className="mt-3 space-y-2" aria-label="Pages we couldn't verify">
          {greyed.map((p, i) => (
            <li key={`g${i}`} className="rounded-md border border-dashed border-border p-2 text-muted">
              <PageFacts page={p} />
              <p className="mt-1 text-[14px]">{p.unverifiedText}</p>
            </li>
          ))}
        </ul>
      ) : null}

      {error ? (
        <ErrorAlert
          error={error}
          context="add_company"
          onRetry={add}
          onDismiss={() => setError(null)}
          handlers={{ open_existing: error?.data?.companyId ? () => router.push(`/companies/${encodeURIComponent(error.data.companyId)}`) : undefined }}
          className="mt-3"
        />
      ) : null}

      {!watchedId ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {c.selectable.length ? (
            <Button onClick={add} loading={busy} disabled={!ids.length}>
              Add {c.name}
            </Button>
          ) : (
            <>
              <Badge tone="muted">Couldn&apos;t verify a hiring page</Badge>
              <Button variant="secondary" onClick={onPaste}>
                Paste a link instead
              </Button>
            </>
          )}
          {c.selectable.length && !ids.length ? <span className="text-[14px] text-muted">Pick at least one hiring page.</span> : null}
        </div>
      ) : null}
    </li>
  );
}

/**
 * @param {{onAdded:(res:any) => void, onPaste:() => void}} props
 */
export default function SearchByName({ onAdded, onPaste }) {
  const { aiUsage } = useUser();
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [workId, setWorkId] = useState(null);
  const [query, setQuery] = useState("");
  const [startError, setStartError] = useState(null);
  const [workError, setWorkError] = useState(null);
  const [result, setResult] = useState(null);
  const noBudget = aiUsage && Number(aiUsage.budgetCents) === 0;

  const candidates = useMemo(() => (Array.isArray(result?.candidates) ? result.candidates.map(candidateView) : []), [result]);

  function validate() {
    const e = {};
    const n = name.trim();
    if (n.length < 2) e.name = "Type at least 2 characters of the company name.";
    else if (n.length > 120) e.name = "Keep the name under 120 characters.";
    if (city.trim().length > 80) e.city = "Keep the city under 80 characters.";
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function search(e) {
    e?.preventDefault?.();
    if (!validate()) return;
    setBusy(true);
    setStartError(null);
    setWorkError(null);
    setResult(null);
    try {
      const body = { name: name.trim(), city: city.trim() || null, state: state || null };
      const res = await api("/api/companies/search", { method: "POST", body });
      setQuery(body.name);
      setWorkId(res.workItemId);
    } catch (err) {
      if (err.code === "invalid_input" && ["name", "city", "state"].includes(err.field)) {
        setErrors({ [err.field]: err.message || describeError(err).message });
      } else setStartError(err);
    } finally {
      setBusy(false);
    }
  }

  const pasteAction = { label: "Paste a link", onClick: onPaste };
  if (noBudget) {
    return (
      <Alert tone="info" action={pasteAction}>
        {describeError({ code: "research_unavailable" }).message} You can still add a company by pasting the link to its hiring page.
      </Alert>
    );
  }

  return (
    <div>
      <form onSubmit={search} noValidate className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <TextField label="Company name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} error={errors.name} placeholder="Mercury Insurance" autoComplete="organization" />
        <TextField label="City (optional)" value={city} onChange={(e) => setCity(e.target.value)} maxLength={80} error={errors.city} placeholder="Los Angeles" />
        <SelectField label="State (optional)" options={STATE_OPTIONS} value={state} onChange={(e) => setState(e.target.value)} error={errors.state} />
        <div className="sm:col-span-3">
          <Button type="submit" loading={busy} disabled={Boolean(workId)}>
            Search
          </Button>
          <p className="mt-2 text-[14px] text-muted">We search the web, then check each hiring page we find. Only pages we could check can be added. A search uses some of today&apos;s AI allowance.</p>
        </div>
      </form>

      <div className="mt-4 space-y-3">
        {startError ? <ErrorAlert error={startError} context="search" onRetry={search} onDismiss={() => setStartError(null)} extraActions={[pasteAction]} /> : null}
        {workId ? (
          <WorkProgress
            key={workId}
            id={workId}
            label={`Searching for “${query}”`}
            expectedText={RESEARCH_EXPECTED_TEXT}
            slowAfterMs={RESEARCH_SLOW_MS}
            describe={(w) => researchStageLine(w?.progress)}
            onDone={(r) => {
              setWorkId(null);
              setResult(r || { candidates: [], foundNothing: true });
            }}
            onFailed={(err) => {
              setWorkId(null);
              setWorkError(err);
            }}
            onCancelled={() => setWorkId(null)}
          />
        ) : null}
        {workError ? <ErrorAlert error={workError} context="search" onRetry={search} onDismiss={() => setWorkError(null)} extraActions={[pasteAction]} /> : null}

        {result ? (
          <>
            {result.incomplete ? (
              <Alert tone="neutral" compact>
                Results may be incomplete. Some pages couldn&apos;t be read.
              </Alert>
            ) : null}
            {result.foundNothing || candidates.length === 0 ? (
              <Alert tone="info" action={pasteAction}>
                {describeError({ code: "research_found_nothing" }).message}
              </Alert>
            ) : null}
            {candidates.length ? (
              <>
                <h2 className="text-[18px] font-semibold">
                  {candidates.length === 1 ? "1 possible match" : `${candidates.length} possible matches`} for &ldquo;{query}&rdquo;
                </h2>
                <ul className="space-y-3">
                  {candidates.map((c) => (
                    <CandidateCard key={c.key} candidate={c} onAdded={onAdded} onPaste={onPaste} />
                  ))}
                </ul>
              </>
            ) : null}
            <SourcesList sources={result.sources} />
          </>
        ) : null}
      </div>
    </div>
  );
}

/** The pages the search cited (≤ 20), as host links. */
function SourcesList({ sources }) {
  const links = (Array.isArray(sources) ? sources : []).map((s) => ({ link: verifiedLink(s?.url), title: typeof s?.title === "string" ? s.title.slice(0, 200) : "" })).filter((s) => s.link);
  if (!links.length) return null;
  return (
    <details className="rounded-md border border-border bg-surface p-3 text-[14px]">
      <summary className="min-h-[24px] cursor-pointer font-semibold">Pages we read ({links.length})</summary>
      <ul className="mt-2 space-y-1">
        {links.map((s, i) => (
          <li key={i} className="break-anywhere">
            <HostLink link={s.link} />
            {s.title ? <span className="text-muted"> · {s.title}</span> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}
