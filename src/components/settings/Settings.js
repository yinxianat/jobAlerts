"use client";
/**
 * /settings (UX §14): Account (display name, email, username, change
 * password) · Keep me signed in for (presets or a custom date ≤ 1 year,
 * "Apply to this device now") · Devices (sign out one, or everywhere else)
 * · Job tracking (stale days) · AI usage today · Delete account.
 */
import { useState } from "react";
import { api } from "#lib/client/api.js";
import { useApi, useNow } from "#lib/client/hooks.js";
import { relativeTime, formatDate, formatCents, daysUntilDate, toDateInputValue } from "#lib/client/format.js";
import { passwordProblem } from "#lib/client/validate.js";
import { describeError } from "#lib/client/errors.js";
import Button from "@/components/ui/Button.js";
import Dialog from "@/components/ui/Dialog.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextField } from "@/components/ui/Field.js";
import { Badge, ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import { useUser } from "@/components/app/UserContext.js";
import { signOut } from "@/components/app/signOut.js";
import { announceAuthChange } from "#lib/client/account-switch.js";
import { PasswordField } from "@/components/auth/parts.js";

const PRESETS = [1, 7, 30, 90, 180, 365];

function Section({ title, children, id }) {
  return (
    <section aria-labelledby={id} className="rounded-md border border-border bg-surface p-4 shadow-1 sm:p-5">
      <h2 id={id} className="mb-3 text-[20px] font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function useSaver() {
  const { toast } = useToast();
  const { setUser } = useUser();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  async function patch(key, body, message = "Saved ✓") {
    setBusy(key);
    setError(null);
    try {
      const res = await api("/api/me", { method: "PATCH", body });
      setUser(res?.user || body);
      toast({ message });
      return true;
    } catch (err) {
      setError({ key, err, body, message });
      return false;
    } finally {
      setBusy(null);
    }
  }
  return { busy, error, setError, patch };
}

function AccountSection() {
  const { user } = useUser();
  const { busy, error, setError, patch } = useSaver();
  const [name, setName] = useState(user?.displayName || "");
  return (
    <Section title="Account" id="s-account">
      <dl className="grid gap-2 sm:grid-cols-[140px_1fr]">
        <dt className="text-muted">Username</dt>
        <dd className="font-semibold break-anywhere">{user?.username}</dd>
        <dt className="text-muted">Email</dt>
        <dd className="break-anywhere">{user?.email}</dd>
      </dl>
      <div className="mt-4 flex flex-wrap items-end gap-2">
        <TextField label="Display name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="min-w-[220px] flex-1" />
        <Button variant="secondary" loading={busy === "name"} disabled={name.trim() === (user?.displayName || "")} onClick={() => patch("name", { displayName: name.trim().slice(0, 80) })}>
          Save
        </Button>
      </div>
      {error ? <ErrorAlert error={error.err} context="settings" onRetry={() => patch(error.key, error.body, error.message)} onDismiss={() => setError(null)} className="mt-3" /> : null}
      <ChangePassword />
    </Section>
  );
}

function ChangePassword() {
  const { user } = useUser();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    const problems = { current: current ? null : "Enter your current password.", next: passwordProblem(next, { username: user?.username, email: user?.email }) };
    setErrors(problems);
    setError(null);
    if (problems.current || problems.next) return;
    setBusy(true);
    try {
      await api("/api/me/password", { method: "POST", body: { current, next } });
      toast({ message: "Password changed. You've been signed out of other devices." });
      setOpen(false);
      setCurrent("");
      setNext("");
    } catch (err) {
      if (err.code === "invalid_credentials" || err.code === "wrong_password" || err.code === "invalid_password" || err.field === "current") setErrors({ current: "Your current password isn't right." });
      else if (err.field === "next" || err.field === "password") setErrors({ next: err.message });
      else setError(err);
    } finally {
      setBusy(false);
    }
  }
  if (!open) {
    return (
      <Button variant="secondary" className="mt-4" onClick={() => setOpen(true)}>
        Change password
      </Button>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="mt-4 space-y-3 rounded-md border border-border p-3">
      <PasswordField label="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} error={errors.current} autoComplete="current-password" name="current" />
      <PasswordField label="New password" value={next} onChange={(e) => setNext(e.target.value)} error={errors.next} helper="At least 10 characters." showStrength autoComplete="new-password" name="next" />
      {error ? <ErrorAlert error={error} context="settings" onRetry={() => submit({ preventDefault() {} })} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={busy}>
          Change password
        </Button>
        <Button variant="text" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function SessionLengthSection() {
  const { user } = useUser();
  const { busy, error, setError, patch } = useSaver();
  const current = Number(user?.sessionDays) || 90;
  const [choice, setChoice] = useState(PRESETS.includes(current) ? String(current) : "custom");
  const [date, setDate] = useState("");
  const [dateError, setDateError] = useState(null);
  const [{ today, maxDate }] = useState(() => {
    const d = new Date();
    const max = new Date(d);
    max.setFullYear(d.getFullYear() + 1);
    return { today: toDateInputValue(d), maxDate: toDateInputValue(max) };
  });

  function chosenDays() {
    if (choice !== "custom") return Number(choice);
    const d = daysUntilDate(date);
    if (!d) {
      setDateError("Pick a date from tomorrow up to one year from today.");
      return null;
    }
    setDateError(null);
    return d;
  }
  async function save(applyToCurrent) {
    const days = chosenDays();
    if (!days) return;
    await patch(applyToCurrent ? "apply" : "days", { sessionDays: days, ...(applyToCurrent ? { applyToCurrent: true } : {}) }, applyToCurrent ? "Saved ✓. This device now stays signed in that long." : "Saved ✓");
  }
  return (
    <Section title="Keep me signed in for" id="s-session">
      <fieldset>
        <legend className="sr-only">Keep me signed in for</legend>
        <div className="flex flex-wrap gap-2">
          {[...PRESETS.map((d) => ({ v: String(d), l: d === 1 ? "1 day" : `${d} days` })), { v: "custom", l: "Until a date" }].map((o) => (
            <label key={o.v} className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-sm border px-3 font-semibold ${choice === o.v ? "border-accent bg-accent-soft text-accent" : "border-border"}`}>
              <input type="radio" name="sessionDays" value={o.v} checked={choice === o.v} onChange={() => setChoice(o.v)} className="h-4 w-4 accent-[var(--accent)]" />
              {o.l}
            </label>
          ))}
        </div>
      </fieldset>
      {choice === "custom" ? <TextField className="mt-3 max-w-[240px]" label="Until" type="date" min={today} max={maxDate} value={date} onChange={(e) => setDate(e.target.value)} error={dateError} helper="Up to one year from today." /> : null}
      <p className="mt-3 text-[14px] text-muted">
        Now: {current === 1 ? "1 day" : `${current} days`}. Applies next time you sign in.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => save(false)} loading={busy === "days"}>
          Save
        </Button>
        <Button variant="text" onClick={() => save(true)} loading={busy === "apply"}>
          Apply to this device now
        </Button>
      </div>
      {error ? <ErrorAlert error={error.err} context="settings" onRetry={() => patch(error.key, error.body, error.message)} onDismiss={() => setError(null)} className="mt-3" /> : null}
    </Section>
  );
}

function DevicesSection() {
  const { status, data, error, refresh } = useApi("/api/sessions");
  const { toast } = useToast();
  const now = useNow();
  const [busy, setBusy] = useState(null);
  const [actionError, setActionError] = useState(null);
  const sessions = Array.isArray(data?.sessions) ? data.sessions : [];

  async function revoke(s) {
    if (s.current) return signOut();
    setBusy(s.id);
    setActionError(null);
    try {
      await api(`/api/sessions/${encodeURIComponent(s.id)}`, { method: "DELETE" });
      toast({ message: "Signed out that device." });
      refresh();
    } catch (err) {
      setActionError({ err, retry: () => revoke(s) });
    } finally {
      setBusy(null);
    }
  }
  async function others() {
    setBusy("others");
    setActionError(null);
    try {
      await api("/api/auth/logout-others", { method: "POST", body: {} });
      toast({ message: "Signed out everywhere else." });
      refresh();
    } catch (err) {
      setActionError({ err, retry: others });
    } finally {
      setBusy(null);
    }
  }
  return (
    <Section title="Devices" id="s-devices">
      {status === "loading" && !data ? (
        <Skeleton lines={3} height={18} />
      ) : !data ? (
        <ErrorState title="We couldn't load your devices." error={error} onRetry={refresh} />
      ) : (
        <>
          <ul className="divide-y divide-border">
            {sessions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0">
                  <p className="font-semibold break-anywhere">
                    {s.userAgentLabel || "Unknown device"} {s.current ? <Badge tone="success">This device</Badge> : null}
                  </p>
                  <p className="text-[14px] text-muted break-anywhere">
                    {[s.ipHint, s.lastSeenAt ? `active ${relativeTime(s.lastSeenAt, now)}` : null, s.expiresAt ? `signed in until ${formatDate(s.expiresAt)}` : null].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <Button variant="text" onClick={() => revoke(s)} loading={busy === s.id}>
                  Sign out
                </Button>
              </li>
            ))}
          </ul>
          {sessions.filter((s) => !s.current).length ? (
            <Button variant="secondary" className="mt-3" onClick={others} loading={busy === "others"}>
              Sign out everywhere else
            </Button>
          ) : null}
          {actionError ? <ErrorAlert error={actionError.err} context="settings" onRetry={actionError.retry} onDismiss={() => setActionError(null)} className="mt-3" /> : null}
        </>
      )}
    </Section>
  );
}

function TrackingSection() {
  const { user } = useUser();
  const { busy, error, setError, patch } = useSaver();
  const [days, setDays] = useState(String(user?.staleDays ?? 14));
  const n = Number(days);
  const valid = Number.isInteger(n) && n >= 1 && n <= 90;
  return (
    <Section title="Job tracking" id="s-tracking">
      <div className="flex flex-wrap items-end gap-2">
        <TextField
          label="Nudge me about applications with no update after (days)"
          inputMode="numeric"
          value={days}
          onChange={(e) => setDays(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))}
          error={days && !valid ? "Use a number from 1 to 90." : null}
          className="max-w-[360px] flex-1"
        />
        <Button variant="secondary" disabled={!valid || n === user?.staleDays} loading={busy === "stale"} onClick={() => patch("stale", { staleDays: n })}>
          Save
        </Button>
      </div>
      {error ? <ErrorAlert error={error.err} context="settings" onRetry={() => patch(error.key, error.body, error.message)} onDismiss={() => setError(null)} className="mt-3" /> : null}
    </Section>
  );
}

function AiUsageSection() {
  const { aiUsage } = useUser();
  return (
    <Section title="AI usage today" id="s-ai">
      {aiUsage && Number.isFinite(Number(aiUsage.budgetCents)) ? (
        <p className="tabular">
          {formatCents(aiUsage.usedCents)} of {formatCents(aiUsage.budgetCents)} used
          <span className="text-muted"> · resets at midnight Pacific</span>
        </p>
      ) : (
        <p className="text-muted">No AI usage information yet.</p>
      )}
    </Section>
  );
}

function DeleteSection() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // R2-22 (SEC-R1): deleting the account needs the password as well as DELETE.
  const pwError = error && (error.field === "password" || error.code === "invalid_credentials" || error.code === "wrong_password" || error.code === "invalid_password") ? describeError(error, "delete_account").message : null;
  async function del() {
    if (text !== "DELETE" || !password) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/me", { method: "DELETE", body: { confirm: "DELETE", password } });
      announceAuthChange("logout");
      window.location.replace("/login");
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  return (
    <Section title="Delete account" id="s-delete">
      <p className="text-muted">This deletes your profile, watched companies, job tracking and notes. It can&apos;t be undone.</p>
      <Button variant="danger-text" className="mt-3" onClick={() => setOpen(true)}>
        Delete my account
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Delete your account?"
        description="Enter your password and type DELETE to confirm. This can't be undone."
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={text !== "DELETE" || !password} loading={busy} onClick={del}>
              Delete account
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <PasswordField label="Your password" value={password} onChange={(e) => setPassword(e.target.value)} error={pwError} autoComplete="current-password" name="delete-password" />
          <TextField label="Type DELETE" value={text} onChange={(e) => setText(e.target.value)} autoCapitalize="characters" autoComplete="off" />
        </div>
        {error && !pwError ? <ErrorAlert error={error} context="settings" onRetry={del} className="mt-3" /> : null}
      </Dialog>
    </Section>
  );
}

export default function Settings() {
  return (
    <div className="max-w-[760px]">
      <PageHeader title="Settings" />
      <div className="space-y-5">
        <AccountSection />
        <SessionLengthSection />
        <DevicesSection />
        <TrackingSection />
        <AiUsageSection />
        <DeleteSection />
      </div>
    </div>
  );
}
