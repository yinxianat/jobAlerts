"use client";
/**
 * /profile (UX §14). Save → "Saved ✓. Re-scoring your matches…", then the
 * re-score work item is followed quietly until it's done.
 */
import { useEffect, useState } from "react";
import { api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import { pollWork } from "#lib/client/poll.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { PageHeader, Skeleton, ErrorState } from "@/components/ui/Misc.js";
import ProfileFields from "./ProfileFields.js";
import { toBody, toForm } from "./profileShape.js";

export default function Profile() {
  const { status, data, error, refresh } = useApi("/api/profile");
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [saved, setSaved] = useState(null); // "rescoring" | "done" | null

  useEffect(() => {
    if (data && !form) queueMicrotask(() => setForm(toForm(data.profile)));
  }, [data, form]);

  async function save(e) {
    e?.preventDefault();
    setSaving(true);
    setSaveError(null);
    setFieldErrors({});
    setSaved(null);
    try {
      const res = await api("/api/profile", { method: "PUT", body: toBody(form) });
      if (res?.profile) setForm(toForm(res.profile));
      setSaved("rescoring");
      if (res?.rescoreWorkItemId) {
        pollWork(res.rescoreWorkItemId)
          .then((w) => setSaved(w.status === "DONE" ? "done" : null))
          .catch(() => setSaved(null));
      } else setSaved("done");
    } catch (err) {
      if (err.field) setFieldErrors({ [err.field]: err.message || "Check this field." });
      else setSaveError(err);
    } finally {
      setSaving(false);
    }
  }

  if (status === "loading" || (!form && !error)) return <><PageHeader title="Profile" /><Skeleton lines={8} height={22} /></>;
  if (!form) return <><PageHeader title="Profile" /><ErrorState title="We couldn't load your profile." error={error} onRetry={refresh} /></>;

  return (
    <form onSubmit={save} noValidate className="max-w-[720px]">
      <PageHeader title="Profile" subtitle="What you're looking for. We use it to pick and score matching jobs." />
      <ProfileFields form={form} setForm={setForm} errors={fieldErrors} />
      {saveError ? <ErrorAlert error={saveError} context="save" onRetry={save} className="mt-5" /> : null}
      <div className="sticky bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+8px)] mt-6 flex flex-wrap items-center gap-3 rounded-md bg-bg/95 py-2 lg:bottom-4">
        <Button type="submit" loading={saving}>
          Save
        </Button>
        <p role="status" className="text-[15px]">
          {saved === "rescoring" ? "Saved ✓. Re-scoring your matches…" : saved === "done" ? "Saved ✓. Your matches are up to date." : ""}
        </p>
      </div>
    </form>
  );
}
