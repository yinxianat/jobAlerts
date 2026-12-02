"use client";
/** "Registration: Open [Close registration]" with a confirm dialog (UX §16). */
import { useState } from "react";
import { api } from "#lib/client/api.js";
import Button from "@/components/ui/Button.js";
import Dialog from "@/components/ui/Dialog.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { Skeleton } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import { useAdminData } from "./useAdminData.js";

export default function RegistrationSwitch() {
  const { status, data, error, refresh } = useAdminData("/api/admin/settings");
  const { toast } = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const open = data?.registrationOpen ?? data?.settings?.registrationOpen;

  async function flip() {
    setBusy(true);
    setSaveError(null);
    try {
      await api("/api/admin/settings", { method: "PATCH", body: { registrationOpen: !open } });
      toast({ message: open ? "Registration closed. Invited people can still join." : "Registration opened." });
      setConfirm(false);
      refresh();
    } catch (err) {
      setSaveError(err);
    } finally {
      setBusy(false);
    }
  }

  if (status === "loading") return <Skeleton lines={1} height={28} widths={["240px"]} />;
  if (typeof open !== "boolean") return <ErrorAlert error={error || { code: "unavailable" }} onRetry={refresh} compact />;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-surface p-3">
      <p>
        Registration: <strong>{open ? "Open" : "Closed"}</strong>
      </p>
      <Button variant={open ? "danger-text" : "secondary"} onClick={() => setConfirm(true)}>
        {open ? "Close registration" : "Open registration"}
      </Button>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={open ? "Close registration?" : "Open registration?"}
        description={open ? "New people can't create accounts. People with an invite can still join." : "Anyone with the link can create an account. New accounts start with no AI budget."}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button variant={open ? "danger" : "primary"} onClick={flip} loading={busy}>
              {open ? "Close registration" : "Open registration"}
            </Button>
          </>
        }
      >
        {saveError ? <ErrorAlert error={saveError} context="admin" onRetry={flip} /> : null}
      </Dialog>
    </div>
  );
}
