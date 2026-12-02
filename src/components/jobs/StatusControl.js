"use client";
/**
 * Job status control (UX §8.2, plan §12): pick a status, a date ("Applied
 * on…", back-dating allowed) and an optional note, then save. Moving
 * backwards is allowed.
 *
 * R2-9 (QA-6): the parent must NOT key this on the job status. When `current`
 * changes (the mark-seen response, or a save elsewhere), the picked status is
 * reconciled only if the user hasn't touched it, and the typed note is kept.
 * The note clears only after a save that succeeded (`onSave` resolves true).
 */
import { useId, useState } from "react";
import { SETTABLE_STATUSES, STATUS_DATE_LABEL, jobStatusView } from "#lib/client/status.js";
import { toDateInputValue, dateInputToIso } from "#lib/client/format.js";
import { TextField, TextArea } from "@/components/ui/Field.js";
import Button from "@/components/ui/Button.js";

const initialPick = (current) => (SETTABLE_STATUSES.includes(current) ? current : "SAVED");

/**
 * @param {{current:string, onSave:(body:{status:string, at?:string, note?:string}) => Promise<boolean|void>, busy?:boolean}} props
 */
export default function StatusControl({ current, onSave, busy }) {
  const groupId = useId();
  const [status, setStatusRaw] = useState(() => initialPick(current));
  const [touched, setTouched] = useState(false);
  const [seenCurrent, setSeenCurrent] = useState(current);
  if (seenCurrent !== current) {
    // Adjust state during render (React docs pattern), never remount.
    setSeenCurrent(current);
    if (!touched) setStatusRaw(initialPick(current));
  }
  const setStatus = (s) => {
    setTouched(true);
    setStatusRaw(s);
  };
  const [date, setDate] = useState(() => toDateInputValue());
  const [note, setNote] = useState("");
  const [dateError, setDateError] = useState(null);
  const today = toDateInputValue();
  const changed = status !== current;

  async function save() {
    if (date > today) return setDateError("Pick today or an earlier date.");
    setDateError(null);
    const ok = await onSave({ status, at: dateInputToIso(date) || undefined, ...(note.trim() ? { note: note.trim().slice(0, 2000) } : {}) });
    if (ok !== false) {
      setNote("");
      setTouched(false);
    }
  }

  return (
    <div className="rounded-md border border-border bg-surface p-4">
      <p id={groupId} className="mb-2 text-[14px] font-semibold">
        Status
      </p>
      <div role="radiogroup" aria-labelledby={groupId} className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {SETTABLE_STATUSES.map((s) => {
          const on = s === status;
          return (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setStatus(s)}
              className={`min-h-[44px] rounded-sm border px-2 text-[15px] font-semibold ${on ? "border-accent bg-accent-soft text-accent" : "border-border hover:bg-surface-2"}`}
            >
              {jobStatusView(s).label}
              {s === current ? <span className="sr-only"> (current)</span> : null}
            </button>
          );
        })}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-[200px_1fr]">
        <TextField label={`${STATUS_DATE_LABEL[status] || "On"}…`} type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} error={dateError} />
        <TextArea label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} minHeight={44} placeholder="For example: recruiter call booked" />
      </div>
      <Button className="mt-3" onClick={save} loading={busy} disabled={!changed && !note.trim()}>
        {changed ? `Move to ${jobStatusView(status).label}` : "Add note"}
      </Button>
    </div>
  );
}
