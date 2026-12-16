"use client";
/**
 * Admin portal (UX §16, plan §21). Adapted from AhaReading
 * src/components/admin/AdminPortal.js on 2026-11-27. Tabs live in ?tab=
 * (Leeway rule 49j); each tab degrades on its own instead of blanking the page.
 */
import { useCallback, useState } from "react";
import Tabs from "@/components/ui/Tabs.js";
import Button from "@/components/ui/Button.js";
import { FullPageError } from "@/components/ui/Misc.js";
import { useUser } from "@/components/app/UserContext.js";
import RegistrationSwitch from "./RegistrationSwitch.js";
import Overview from "./tabs/Overview.js";
import CheckRuns from "./tabs/CheckRuns.js";
import Sources from "./tabs/Sources.js";
import Work from "./tabs/Work.js";
import AiCalls from "./tabs/AiCalls.js";
import FactsProposals from "./tabs/FactsProposals.js";
import Errors from "./tabs/Errors.js";
import Users from "./tabs/Users.js";
import Infrastructure from "./tabs/Infrastructure.js";

export const ADMIN_TABS = [
  { id: "overview", label: "Overview" },
  { id: "check-runs", label: "Check runs" },
  { id: "sources", label: "Sources" },
  { id: "work", label: "Work queue" },
  { id: "ai", label: "AI & cost" },
  { id: "facts", label: "Facts" },
  { id: "errors", label: "Errors" },
  { id: "users", label: "Users" },
  { id: "infrastructure", label: "Infrastructure" },
];

const PANELS = { overview: Overview, "check-runs": CheckRuns, sources: Sources, work: Work, ai: AiCalls, facts: FactsProposals, errors: Errors, users: Users, infrastructure: Infrastructure };

const PARAM_KEYS = ["run", "source", "q"];

/** @param {{initialTab:string, initialParams?:{run?:string, source?:string, q?:string}}} props */
export default function AdminPortal({ initialTab, initialParams = {} }) {
  const { user } = useUser();
  const [tab, setTab] = useState(PANELS[initialTab] ? initialTab : "overview");
  const [params, setParams] = useState(() => Object.fromEntries(PARAM_KEYS.filter((k) => initialParams[k]).map((k) => [k, String(initialParams[k])])));
  const [nav, setNav] = useState(0);
  const [meta, setMeta] = useState({ refresh: null, updatedAt: 0 });
  const registerRefresh = useCallback((refresh, updatedAt) => setMeta({ refresh, updatedAt }), []);

  /** Switch tab; `next` opens one item there (R2-13: {run}, {source}, {q}). */
  const go = (id, next = {}) => {
    const clean = Object.fromEntries(PARAM_KEYS.filter((k) => next[k]).map((k) => [k, String(next[k])]));
    setTab(id);
    setParams(clean);
    setNav((n) => n + 1);
    const qs = new URLSearchParams({ tab: id, ...clean }).toString();
    window.history.replaceState(window.history.state, "", `/admin?${qs}`);
    window.scrollTo({ top: 0 });
  };

  if (!(user?.isAdmin || user?.role === "ADMIN")) {
    return <FullPageError title="This area is for admins." body="Your account doesn't have admin access." primary={{ label: "Go to Skill Mall", href: "/mall" }} icon="shield" />;
  }
  const Panel = PANELS[tab];
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-semibold">Admin</h1>
        <RegistrationSwitch />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs tabs={ADMIN_TABS} value={tab} onChange={go} ariaLabel="Admin sections" idPrefix="admin" className="min-w-0 flex-1" />
        <div className="flex items-center gap-2">
          {meta.updatedAt ? <span className="text-[13px] text-muted">Updated {new Date(meta.updatedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" })}</span> : null}
          <Button variant="secondary" icon="refresh" onClick={() => meta.refresh?.()}>
            Refresh
          </Button>
        </div>
      </div>
      <div role="tabpanel" id={`admin-panel-${tab}`} aria-labelledby={`admin-${tab}`} className="mt-5">
        <Panel key={`${tab}:${nav}`} go={go} params={params} registerRefresh={registerRefresh} />
      </div>
    </div>
  );
}
