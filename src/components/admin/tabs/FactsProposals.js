"use client";
/**
 * Admin → Facts: pending company-facts proposals (Brief V1-18). A research result that
 * changes a known value is never applied automatically; an admin applies or dismisses it
 * with POST /api/admin/companies/:id/facts.
 *
 * Listing: GET /api/admin/facts-proposals → {items:[{companyId, companyName, proposal}]}
 * (requested from Backend-Research; see PLANS/reviews/phase2-build-frontend.md §5). Until
 * that route exists the tab says so and offers a lookup by company link or id, which uses
 * the existing GET /api/admin/companies/:id/facts.
 */
import { useState } from "react";
import { api, isMissingRoute } from "#lib/client/api.js";
import { formatDate } from "#lib/client/format.js";
import { companyIdFrom } from "#lib/client/research.js";
import { ErrorState, Skeleton } from "@/components/ui/Misc.js";
import Alert from "@/components/ui/Alert.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextField } from "@/components/ui/Field.js";
import { ProposalNote } from "@/components/companies/CompanyFacts.js";
import { Section, useAdminData, useRegister } from "../useAdminData.js";

function ProposalItem({ item, onChanged }) {
  return (
    <li className="rounded-md border border-border bg-surface p-4 shadow-1">
      <p className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <a href={`/companies/${encodeURIComponent(item.companyId)}`} className="font-semibold break-anywhere">
          {item.companyName || item.companyId}
        </a>
        {item.proposal?.createdAt ? <span className="text-[14px] text-muted">Found {formatDate(item.proposal.createdAt)}</span> : null}
      </p>
      <ProposalNote proposal={item.proposal} companyId={item.companyId} isAdmin onChanged={onChanged} />
    </li>
  );
}

function Lookup() {
  const [value, setValue] = useState("");
  const [fieldError, setFieldError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [found, setFound] = useState(null);

  async function look(e) {
    e?.preventDefault?.();
    const id = companyIdFrom(value);
    setFieldError(id ? null : "Paste a company page link (…/companies/…) or a company id.");
    setError(null);
    setFound(null);
    if (!id) return;
    setBusy(true);
    try {
      const res = await api(`/api/admin/companies/${encodeURIComponent(id)}/facts`);
      setFound({ companyId: id, facts: res?.facts || null });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <form onSubmit={look} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <TextField className="min-w-0 flex-1" label="Company link or id" value={value} onChange={(e) => setValue(e.target.value)} error={fieldError} maxLength={2048} />
        <Button type="submit" className="sm:mt-[26px]" loading={busy}>
          Look up
        </Button>
      </form>
      {error ? <ErrorAlert error={error} context="admin" onRetry={look} onDismiss={() => setError(null)} className="mt-3" compact /> : null}
      {found ? (
        <div className="mt-3">
          {found.facts?.proposal ? (
            <ul>
              <ProposalItem item={{ companyId: found.companyId, companyName: null, proposal: found.facts.proposal }} onChanged={() => look()} />
            </ul>
          ) : (
            <Alert tone="neutral" compact>
              This company has no pending facts change.
            </Alert>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function FactsProposals({ registerRefresh }) {
  const { status, data, error, refresh, updatedAt } = useAdminData("/api/admin/facts-proposals");
  useRegister(registerRefresh, refresh, updatedAt);
  const missing = status === "error" && isMissingRoute(error);
  const items = Array.isArray(data?.items) ? data.items.filter((i) => i && i.companyId && i.proposal) : [];
  return (
    <div>
      <p className="text-muted">When research finds a different value for a fact we already had, it waits here. Measured facts never change through research.</p>
      <Section title="Pending changes">
        {status === "loading" ? (
          <Skeleton lines={4} />
        ) : missing ? (
          <Alert tone="neutral">The list of pending changes isn&apos;t available on this server yet. Look up a company below, or open the company&apos;s page: admins see Apply and Dismiss there.</Alert>
        ) : status === "error" ? (
          <ErrorState title="Couldn't load pending changes." error={error} onRetry={refresh} />
        ) : items.length ? (
          <ul className="space-y-3">
            {items.map((i) => (
              <ProposalItem key={i.companyId} item={i} onChanged={refresh} />
            ))}
          </ul>
        ) : (
          <p>No pending facts changes.</p>
        )}
      </Section>
      <Section title="Review one company">
        <Lookup />
      </Section>
    </div>
  );
}
