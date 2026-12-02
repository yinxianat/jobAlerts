"use client";
/**
 * Admin → Users (UX §16): list and search; [Create account] (email,
 * optional username, role) → "Invite sent to {email}. It expires in 7
 * days."; row actions: Resend invite · Revoke · Send password reset ·
 * Disable/Enable · Make admin/Remove admin · AI budget. Destructive changes
 * ask first; the last admin can't be removed (409 last_admin).
 */
import { useMemo, useState } from "react";
import { api } from "#lib/client/api.js";
import { emailProblem, usernameProblem } from "#lib/client/validate.js";
import { formatCents, formatDate } from "#lib/client/format.js";
import Button from "@/components/ui/Button.js";
import Dialog from "@/components/ui/Dialog.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { SelectField, TextField } from "@/components/ui/Field.js";
import { Badge, DevBox, ErrorState, Skeleton } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import { useUser } from "@/components/app/UserContext.js";
import { text } from "../parts.js";
import { pickList, useAdminData, useRegister } from "../useAdminData.js";

function CreateDialog({ open, onClose, onCreated }) {
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [role, setRole] = useState("USER");
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dev, setDev] = useState(null);
  async function submit() {
    const next = { email: emailProblem(email), username: username.trim() ? usernameProblem(username) : null };
    setErrors(next);
    setError(null);
    if (next.email || next.username) return;
    setBusy(true);
    try {
      const res = await api("/api/admin/users", { method: "POST", body: { email: email.trim(), ...(username.trim() ? { username: username.trim() } : {}), role } });
      onCreated(email.trim());
      if (res?.devLink || res?.devCode) setDev(res);
      else close();
    } catch (err) {
      if (err.field) setErrors({ [err.field]: err.message });
      else setError(err);
    } finally {
      setBusy(false);
    }
  }
  function close() {
    setEmail("");
    setUsername("");
    setRole("USER");
    setErrors({});
    setError(null);
    setDev(null);
    onClose();
  }
  return (
    <Dialog
      open={open}
      onClose={close}
      title="Create account"
      description="We email an invite link and code. They expire in 7 days."
      actions={
        dev ? (
          <Button onClick={close}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button onClick={submit} loading={busy}>
              Send invite
            </Button>
          </>
        )
      }
    >
      {dev ? (
        <DevBox devLink={dev.devLink} devCode={dev.devCode} />
      ) : (
        <div className="space-y-3">
          <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} maxLength={254} />
          <TextField label="Username (optional)" value={username} onChange={(e) => setUsername(e.target.value)} error={errors.username} helper="They can change it when they set up the account." maxLength={30} />
          <SelectField label="Role" options={[{ value: "USER", label: "User" }, { value: "ADMIN", label: "Admin" }]} value={role} onChange={(e) => setRole(e.target.value)} />
          {error ? <ErrorAlert error={error} context="admin" onRetry={submit} /> : null}
        </div>
      )}
    </Dialog>
  );
}

function BudgetDialog({ user, onClose, onSaved }) {
  const [value, setValue] = useState(user && Number.isFinite(user.aiDailyBudgetCents) ? String(user.aiDailyBudgetCents / 100) : "");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const dollars = Number(value);
  const valid = value !== "" && Number.isFinite(dollars) && dollars >= 0 && dollars <= 1000;
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: "PATCH", body: { aiDailyBudgetCents: Math.round(dollars * 100) } });
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={Boolean(user)}
      onClose={onClose}
      title={`AI budget for ${user?.username || user?.email || ""}`}
      description="Dollars per Pacific day. New self-registered users start at $0."
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!valid}>
            Save
          </Button>
        </>
      }
    >
      <TextField label="Daily budget (USD)" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value.replace(/[^0-9.]/g, "").slice(0, 7))} error={value && !valid ? "Use an amount from 0 to 1000." : null} />
      {error ? <ErrorAlert error={error} context="admin" onRetry={save} className="mt-3" /> : null}
    </Dialog>
  );
}

const CONFIRM = {
  disable: (u) => ({ title: `Turn off ${u.username || u.email}?`, body: "They are signed out everywhere and can't sign in until you turn the account back on.", label: "Turn off account", danger: true }),
  revoke: (u) => ({ title: `Withdraw the invite for ${u.email}?`, body: "The link and code in their email stop working.", label: "Withdraw invite", danger: true }),
  demote: (u) => ({ title: `Remove admin from ${u.username || u.email}?`, body: "They lose access to this portal.", label: "Remove admin", danger: true }),
  promote: (u) => ({ title: `Make ${u.username || u.email} an admin?`, body: "Admins can see every user, error and source, and change accounts.", label: "Make admin", danger: false }),
};

export default function Users({ registerRefresh }) {
  const { status, data, error, refresh, updatedAt } = useAdminData("/api/admin/users");
  useRegister(registerRefresh, refresh, updatedAt);
  const { user: me } = useUser();
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [budgetFor, setBudgetFor] = useState(null);
  const [confirm, setConfirm] = useState(null); // {kind, user}
  const [busy, setBusy] = useState(null);
  const [actionError, setActionError] = useState(null);
  const users = useMemo(() => pickList(data, ["users", "items"]), [data]);
  const rows = users.filter((u) => !q.trim() || `${u.email} ${u.username || ""}`.toLowerCase().includes(q.trim().toLowerCase()));

  async function run(kind, u) {
    setBusy(`${kind}:${u.id}`);
    setActionError(null);
    const id = encodeURIComponent(u.id);
    try {
      if (kind === "resend") await api(`/api/admin/users/${id}/invite`, { method: "POST", body: {} });
      else if (kind === "revoke") await api(`/api/admin/users/${id}/revoke-invite`, { method: "POST", body: {} });
      else if (kind === "reset") await api(`/api/admin/users/${id}/reset`, { method: "POST", body: {} });
      else if (kind === "disable") await api(`/api/admin/users/${id}`, { method: "PATCH", body: { status: "DISABLED" } });
      else if (kind === "enable") await api(`/api/admin/users/${id}`, { method: "PATCH", body: { status: "ACTIVE" } });
      else if (kind === "promote") await api(`/api/admin/users/${id}`, { method: "PATCH", body: { role: "ADMIN" } });
      else if (kind === "demote") await api(`/api/admin/users/${id}`, { method: "PATCH", body: { role: "USER" } });
      const msg = { resend: `Invite sent to ${u.email}. It expires in 7 days.`, revoke: "Invite withdrawn.", reset: `Password reset sent to ${u.email}.`, disable: "Account turned off.", enable: "Account turned on.", promote: "Now an admin.", demote: "Admin removed." }[kind];
      toast({ message: msg });
      refresh();
    } catch (err) {
      setActionError({ err, retry: () => run(kind, u) });
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }
  const ask = (kind, u) => (CONFIRM[kind] ? setConfirm({ kind, user: u }) : run(kind, u));

  if (status === "loading") return <Skeleton lines={6} />;
  if (!data) return <ErrorState title="Couldn't load users." error={error} onRetry={refresh} />;
  const c = confirm ? CONFIRM[confirm.kind](confirm.user) : null;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <TextField label="Search users" hideLabel placeholder="Search by email or username" type="search" value={q} onChange={(e) => setQ(e.target.value)} className="min-w-[240px] flex-1" />
        <Button icon="plus" onClick={() => setCreating(true)}>
          Create account
        </Button>
      </div>
      {actionError ? <ErrorAlert error={actionError.err} context="admin" onRetry={actionError.retry} onDismiss={() => setActionError(null)} className="mb-3" /> : null}
      {rows.length === 0 ? (
        <p className="py-6 text-center text-muted">No users match.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border bg-surface">
          {rows.map((u) => {
            const isAdmin = u.role === "ADMIN";
            const pending = Boolean(u.invitePendingUntil || u.pendingInvite) || (u.setUp === false && u.selfRegistered === false);
            const disabled = u.status === "DISABLED";
            const self = me?.id === u.id;
            const b = (k) => busy === `${k}:${u.id}`;
            return (
              <li key={u.id} className="p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold break-anywhere">{u.username || "(not set up yet)"}</span>
                  <span className="text-muted break-anywhere">{u.email}</span>
                  {isAdmin ? <Badge tone="info">Admin</Badge> : null}
                  {disabled ? <Badge tone="danger">Turned off</Badge> : null}
                  {pending ? <Badge tone="warning">Invite pending</Badge> : null}
                  {self ? <Badge tone="muted">You</Badge> : null}
                </div>
                <p className="mt-0.5 text-[13px] text-muted">
                  Joined {formatDate(u.joinedAt || u.createdAt) || "—"}{u.invitePendingUntil ? ` · invite expires ${formatDate(u.invitePendingUntil)}` : ""}{u.locked ? " · locked after failed sign-ins" : ""} · last sign-in {u.lastLoginAt ? formatDate(u.lastLoginAt) : "never"} · AI budget{" "}
                  {Number.isFinite(u.aiDailyBudgetCents) ? `${formatCents(u.aiDailyBudgetCents)}/day` : "default"}{Number.isFinite(u.watching) ? ` · watching ${u.watching}` : ""}
                </p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {pending ? (
                    <>
                      <Button variant="text" loading={b("resend")} onClick={() => ask("resend", u)}>
                        Resend invite
                      </Button>
                      <Button variant="danger-text" loading={b("revoke")} onClick={() => ask("revoke", u)}>
                        Revoke
                      </Button>
                    </>
                  ) : (
                    <Button variant="text" loading={b("reset")} onClick={() => ask("reset", u)}>
                      Send password reset
                    </Button>
                  )}
                  {disabled ? (
                    <Button variant="text" loading={b("enable")} onClick={() => ask("enable", u)}>
                      Enable
                    </Button>
                  ) : (
                    <Button variant="danger-text" loading={b("disable")} onClick={() => ask("disable", u)} disabled={self}>
                      Disable
                    </Button>
                  )}
                  {isAdmin ? (
                    <Button variant="text" loading={b("demote")} onClick={() => ask("demote", u)}>
                      Remove admin
                    </Button>
                  ) : (
                    <Button variant="text" loading={b("promote")} onClick={() => ask("promote", u)}>
                      Make admin
                    </Button>
                  )}
                  <Button variant="text" onClick={() => setBudgetFor(u)}>
                    AI budget
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <CreateDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(email) => {
          toast({ message: `Invite sent to ${email}. It expires in 7 days.` });
          refresh();
        }}
      />
      {budgetFor ? (
        <BudgetDialog
          user={budgetFor}
          onClose={() => setBudgetFor(null)}
          onSaved={() => {
            setBudgetFor(null);
            toast({ message: "Saved ✓" });
            refresh();
          }}
        />
      ) : null}
      <Dialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        title={c?.title || ""}
        description={c?.body}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button variant={c?.danger ? "danger" : "primary"} loading={Boolean(busy)} onClick={() => run(confirm.kind, confirm.user)}>
              {c?.label}
            </Button>
          </>
        }
      />
    </div>
  );
}
