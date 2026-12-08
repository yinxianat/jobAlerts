"use client";
/**
 * FlagCard (UX §4.2), used on Today and Company detail. The sentence comes
 * from the API's `message` (the server's source-error catalogue), falling
 * back to the client copy for the code. Actions are the phase-1 set
 * (ENG-13); "Dismiss for today" never changes the source.
 * `severity:"muted"` (R2-2: a transient failure before day 3, or a check that
 * read only part of the page) renders as one quiet line with the same actions.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { sourceErrorMessage, describeError } from "#lib/client/errors.js";
import { FLAG_ACTIONS, flagActions } from "#lib/client/status.js";
import { formatCheckedAt } from "#lib/client/format.js";
import { relinkOffered } from "#lib/client/research.js";
import { useNow } from "#lib/client/hooks.js";
import Button from "@/components/ui/Button.js";
import Icon from "@/components/ui/icons.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { useToast } from "@/components/ui/Toast.js";

const ACTION_META = { ...FLAG_ACTIONS, find_fresh_link: { label: "Find fresh link" } };

/**
 * @param {object} props
 * @param {{sourceId:string, companyId:string, companyName?:string, label?:string, code:string, message?:string, actions?:any[], checkedAt?:string, severity?:"flag"|"muted", detail?:any}} props.flag
 * @param {boolean} [props.isAdmin]
 * @param {(sourceId:string) => void} [props.onHide] remove the card from the list
 * @param {() => void} [props.onChanged] reload the parent's data
 * @param {(flag:any) => void} [props.onReplace] Edit link handler (default: open the company page)
 * @param {(flag:any) => void} [props.onRelink] Find fresh link handler (default: open the company page with ?relink=)
 * @param {boolean} [props.showCompany]
 */
export default function FlagCard({ flag, isAdmin = false, onHide, onChanged, onReplace, onRelink, showCompany = true }) {
  const router = useRouter();
  const { toast } = useToast();
  const now = useNow();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const id = encodeURIComponent(flag.sourceId);
  const message =
    typeof flag.message === "string" && flag.message
      ? flag.message
      : sourceErrorMessage(flag.code, { company: flag.companyName, ...(flag.detail && typeof flag.detail === "object" ? flag.detail : {}) });

  async function run(action) {
    setError(null);
    if (action === "find_fresh_link") {
      if (onRelink) onRelink(flag);
      else router.push(`/companies/${encodeURIComponent(flag.companyId)}?relink=${id}`);
      return;
    }
    if (action === "replace_url") {
      if (onReplace) onReplace(flag);
      else router.push(`/companies/${encodeURIComponent(flag.companyId)}?replace=${id}`);
      return;
    }
    setBusy(action);
    try {
      if (action === "retry") {
        await api(`/api/sources/${id}/retry`, { method: "POST", body: {} });
        toast({ message: "Checking this page again. Results show here when it's done." });
        onChanged?.();
      } else if (action === "accept_drop") {
        await api(`/api/sources/${id}/accept-drop`, { method: "POST", body: {} });
        toast({ message: isAdmin ? "Accepted. A fresh check will close the missing postings." : "Hidden for you. Other people watching this page aren't affected." });
        onHide?.(flag.sourceId);
        onChanged?.();
      } else if (action === "pause_for_me") {
        await api(`/api/sources/${id}/watch`, { method: "PATCH", body: { paused: true } });
        toast({ message: "Paused for you. We won't flag this page until you resume it." });
        onHide?.(flag.sourceId);
        onChanged?.();
      } else if (action === "remove_for_me") {
        onHide?.(flag.sourceId);
        let undone = false;
        toast({
          message: "Hiring page removed.",
          action: {
            label: "Undo",
            onClick: () => {
              undone = true;
              onChanged?.();
            },
          },
          onExpire: () => {
            if (undone) return;
            api(`/api/sources/${id}/watch`, { method: "DELETE" })
              .then(() => onChanged?.())
              .catch((err) => {
                toast({ message: describeError(err, "save").message.replace("{countdown}", "a moment"), tone: "danger" });
                onChanged?.();
              });
          },
        });
      } else if (action === "dismiss_today") {
        await api(`/api/sources/${id}/dismiss-flag`, { method: "POST", body: {} });
        onHide?.(flag.sourceId);
      }
    } catch (err) {
      setError({ err, action });
    } finally {
      setBusy(null);
    }
  }

  // V1-19: "Find fresh link" leads on broken/outdated/moved/needs-browser pages only (UX §4.2).
  const actions = relinkOffered(flag) ? ["find_fresh_link", ...flagActions(flag.actions)] : flagActions(flag.actions);
  const muted = flag.severity === "muted";
  const checked = flag.checkedAt ? formatCheckedAt(flag.checkedAt, now, { todayWord: true }) : "";
  if (muted) {
    const who = [showCompany ? flag.companyName : null, flag.label].filter(Boolean).join(" · ");
    return (
      <article className="rounded-md border border-border bg-surface px-4 py-3" aria-label={`Couldn't check: ${flag.companyName || flag.label || "hiring page"}`}>
        <p className="break-anywhere">
          {who ? <strong className="font-semibold">{who}: </strong> : null}
          {message}
          {checked ? <span className="text-[14px] text-muted"> · checked {checked}</span> : null}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {actions.map((a) => {
            const meta = ACTION_META[a];
            const label = isAdmin && meta.admin ? meta.admin : meta.label;
            return (
              <Button key={a} variant="text" loading={busy === a} disabled={Boolean(busy) && busy !== a} onClick={() => run(a)}>
                {label}
              </Button>
            );
          })}
        </div>
        {error ? (
          <div className="mt-2">
            <ErrorAlert error={error.err} context={error.action === "retry" ? "source_retry" : "save"} onRetry={() => run(error.action)} onDismiss={() => setError(null)} compact />
          </div>
        ) : null}
      </article>
    );
  }
  return (
    <article className="rounded-md border border-warning/40 bg-warning-soft p-4" aria-label={`Needs attention: ${flag.companyName || "hiring page"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2 font-semibold break-anywhere">
          <Icon name="warning" size={20} className="text-warning" />
          <span>
            {showCompany && flag.companyName ? `${flag.companyName}${flag.label ? " · " : ""}` : ""}
            {flag.label || (showCompany ? "" : "Hiring page")}
          </span>
        </p>
        {checked ? <p className="text-[14px] text-muted">checked {checked}</p> : null}
      </div>
      <p className="mt-1 pl-7 break-anywhere">{message}</p>
      <div className="mt-3 flex flex-wrap gap-2 pl-7">
        {actions.map((a) => {
          const meta = ACTION_META[a];
          const label = isAdmin && meta.admin ? meta.admin : meta.label;
          return (
            <Button key={a} variant={a === actions[0] ? "secondary" : "text"} loading={busy === a} disabled={Boolean(busy) && busy !== a} onClick={() => run(a)}>
              {label}
            </Button>
          );
        })}
      </div>
      {error ? (
        <div className="mt-3 pl-7">
          <ErrorAlert error={error.err} context={error.action === "retry" ? "source_retry" : "save"} onRetry={() => run(error.action)} onDismiss={() => setError(null)} compact />
        </div>
      ) : null}
    </article>
  );
}
