"use client";
/**
 * One hiring page on Company → Overview (UX §9.3, ENG-13, Brief v1 change 4):
 * status, last check, role count, its flag, and per-user actions: Check
 * (retry), Rename, Pause/Resume for me, Replace the link, Remove for me.
 * None of these change the shared source for other watchers.
 */
import { useState } from "react";
import { api } from "#lib/client/api.js";
import { formatCheckedAt, hostOf, safeHref } from "#lib/client/format.js";
import { PLATFORM_LABEL, sourceChipStatus } from "#lib/client/status.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextField } from "@/components/ui/Field.js";
import { useToast } from "@/components/ui/Toast.js";
import { SourceStatusChip } from "@/components/Chips.js";
import FlagCard from "@/components/FlagCard.js";
import RunBanner from "@/components/today/RunBanner.js";
import AddByLink from "./AddByLink.js";
import FindFreshLink from "./FindFreshLink.js";
import { relinkOffered } from "#lib/client/research.js";

/**
 * "Find fresh link" (V1-19) only on BROKEN, OUTDATED, PLATFORM_CHANGED and NEEDS_BROWSER pages.
 * @param {{source:any, company:any, isAdmin:boolean, now:number, startReplace?:boolean, startRelink?:boolean, onChanged:() => void, onRemoved:(id:string) => void, onRestored:(id:string) => void}} props
 */
export default function SourceRow({ source, company, isAdmin, now, startReplace = false, startRelink = false, onChanged, onRemoved, onRestored }) {
  const { toast } = useToast();
  const canRelink = relinkOffered(source);
  const [mode, setMode] = useState(startReplace ? "replace" : startRelink && canRelink ? "relink" : null); // "rename" | "replace" | "relink" | null
  const [label, setLabel] = useState(source.myWatch?.label || source.label || "");
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [runId, setRunId] = useState(null);
  const id = encodeURIComponent(source.id);
  const paused = Boolean(source.myWatch?.paused);
  const name = source.myWatch?.label || source.label || PLATFORM_LABEL[source.platform] || "Hiring page";
  const href = safeHref(source.url);

  async function act(kind, fn) {
    setBusy(kind);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError({ err, kind, fn });
    } finally {
      setBusy(null);
    }
  }

  const retry = () =>
    act("retry", async () => {
      const res = await api(`/api/sources/${id}/retry`, { method: "POST", body: {} });
      if (res?.checkRunId) setRunId(res.checkRunId);
      else onChanged();
    });
  const togglePause = () =>
    act("pause", async () => {
      await api(`/api/sources/${id}/watch`, { method: "PATCH", body: { paused: !paused } });
      toast({ message: paused ? "Resumed. We'll check this page again." : "Paused for you. Other people watching this page aren't affected." });
      onChanged();
    });
  const rename = () =>
    act("rename", async () => {
      await api(`/api/sources/${id}/watch`, { method: "PATCH", body: { label: label.trim().slice(0, 80) || null } });
      setMode(null);
      onChanged();
    });
  const remove = () => {
    onRemoved(source.id);
    let undone = false;
    toast({
      message: "Hiring page removed.",
      action: {
        label: "Undo",
        onClick: () => {
          undone = true;
          onRestored(source.id);
        },
      },
      onExpire: () => {
        if (undone) return;
        api(`/api/sources/${id}/watch`, { method: "DELETE" })
          .then(onChanged)
          .catch(() => {
            onRestored(source.id);
            toast({ message: "Couldn't remove that hiring page. Try again.", tone: "danger" });
          });
      },
    });
  };

  const lastCheck = source.lastCheckedAt ? formatCheckedAt(source.lastCheckedAt, now, { todayWord: true }) : "not checked yet";
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold break-anywhere">{name}</p>
          <p className="text-[14px] text-muted break-anywhere">
            {PLATFORM_LABEL[source.platform] || source.platform}
            {href ? (
              <>
                {" · "}
                <a href={href} target="_blank" rel="noopener noreferrer nofollow">
                  {hostOf(href)} ↗
                </a>
              </>
            ) : null}
          </p>
        </div>
        <SourceStatusChip status={sourceChipStatus(source, { paused })} />
      </div>
      <p className="mt-1 text-[14px] text-muted tabular">
        Last check {lastCheck}
        {Number.isFinite(source.lastJobCount) ? ` · ${source.lastJobCount} ${source.lastJobCount === 1 ? "role" : "roles"}` : ""}
      </p>

      {source.flag && !paused ? (
        <div className="mt-3">
          <FlagCard
            flag={{ ...source.flag, status: source.status, sourceId: source.id, companyId: company.id, companyName: company.displayName || company.name, label: name }}
            isAdmin={isAdmin}
            showCompany={false}
            onHide={() => onChanged()}
            onChanged={onChanged}
            onReplace={() => setMode("replace")}
            onRelink={() => setMode("relink")}
          />
        </div>
      ) : null}

      {runId ? (
        <div className="mt-3">
          <RunBanner
            key={runId}
            runId={runId}
            onFinished={() => {
              setRunId(null);
              onChanged();
            }}
          />
        </div>
      ) : null}

      {mode === "rename" ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <TextField label="Label (only you see it)" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} className="min-w-[220px] flex-1" />
          <Button onClick={rename} loading={busy === "rename"}>
            Save
          </Button>
          <Button variant="text" onClick={() => setMode(null)}>
            Cancel
          </Button>
        </div>
      ) : null}

      {mode === "relink" ? (
        <FindFreshLink
          sourceId={source.id}
          onReplaced={() => {
            setMode(null);
            toast({ message: "Link replaced. The new page is being checked." });
            onChanged();
          }}
          onPaste={() => setMode("replace")}
          onClose={() => setMode(null)}
        />
      ) : null}

      {mode === "replace" ? (
        <div className="mt-3 rounded-md border border-border bg-surface-2 p-3">
          <p className="mb-2 font-semibold">Replace this hiring page</p>
          <AddByLink
            replace={{ sourceId: source.id }}
            onDone={() => {
              setMode(null);
              toast({ message: "Link replaced. The new page is being checked." });
              onChanged();
            }}
          />
          <Button variant="text" className="mt-2" onClick={() => setMode(null)}>
            Cancel
          </Button>
        </div>
      ) : null}

      <div className="mt-2 flex flex-wrap gap-1">
        <Button variant="text" onClick={retry} loading={busy === "retry"} disabled={paused || Boolean(runId)}>
          Check
        </Button>
        <Button variant="text" onClick={() => setMode(mode === "rename" ? null : "rename")}>
          Rename
        </Button>
        <Button variant="text" onClick={togglePause} loading={busy === "pause"}>
          {paused ? "Resume" : "Pause"}
        </Button>
        {canRelink && !(source.flag && !paused) ? (
          <Button variant="text" onClick={() => setMode(mode === "relink" ? null : "relink")}>
            Find fresh link
          </Button>
        ) : null}
        <Button variant="text" onClick={() => setMode(mode === "replace" ? null : "replace")}>
          Edit link
        </Button>
        <Button variant="danger-text" onClick={remove}>
          Remove
        </Button>
      </div>
      {error ? <ErrorAlert error={error.err} context={error.kind === "retry" ? "source_retry" : "save"} onRetry={() => act(error.kind, error.fn)} onDismiss={() => setError(null)} className="mt-2" compact /> : null}
    </li>
  );
}
