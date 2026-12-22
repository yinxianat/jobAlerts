"use client";
/**
 * The settings of a Daily talk room (owner request 2026-12-21): what the sample people talk about. Industry, product
 * (the user's or theirs) and its details, role, level and tech stack; product details can be spoken. Admins can add
 * their "Your work" text from Sample stories (admin-only, owner decision 2026-12-16). Used to make a room and to edit
 * one.
 */
import { useRef, useState } from "react";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextArea, TextField, Toggle } from "@/components/ui/Field.js";
import VoiceInput from "@/components/stories/VoiceInput.js";
import { joinSpoken } from "./aiShared.js";

/** The server's ROOM_FIELDS (ai/prompts/daily-talk.js), kept in step. */
export const ROOM_MAX = { name: 80, industry: 100, product: 150, details: 2000, role: 100, level: 80, stack: 300 };
const KEYS = Object.keys(ROOM_MAX);

/**
 * @param {{initial?:object|null, submitLabel:string, onSubmit:(body:object)=>Promise<void>, onCancel?:()=>void,
 *   admin?:{hasWork:boolean}|null, showPrivacy?:boolean, testId?:string}} props
 *   `onSubmit` throws an ApiError to show; `admin` shows the "Your work" switch.
 */
export default function TalkRoomForm({ initial = null, submitLabel, onSubmit, onCancel, admin = null, showPrivacy = false, testId = "talk-room-form" }) {
  const [f, setF] = useState(() => Object.fromEntries(KEYS.map((k) => [k, initial?.[k] ?? ""])));
  const [useWork, setUseWork] = useState(Boolean(initial?.useWork));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [empty, setEmpty] = useState(false);
  const detailsRef = useRef(null);
  const industryRef = useRef(null);
  const edit = (k) => (e) => {
    setF((x) => ({ ...x, [k]: e.target.value }));
    if (empty) setEmpty(false);
  };
  const tooLong = (k) => (f[k].length > ROOM_MAX[k] ? `Keep this under ${ROOM_MAX[k].toLocaleString("en-US")} characters.` : undefined);
  const over = KEYS.some((k) => tooLong(k));

  async function submit(e) {
    e.preventDefault();
    // One save at a time: a second click (or Enter) while saving would make the same room twice (owner report 2026-12-22).
    if (over || busy) return;
    if (!["industry", "product", "details", "role", "stack"].some((k) => f[k].trim())) {
      setEmpty(true);
      industryRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ ...Object.fromEntries(KEYS.map((k) => [k, f[k].trim()])), ...(admin ? { useWork } : {}) });
      // Saved: the page moves on (opens the room or closes the form); the button stays "Saving…" until then.
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  const field = (k, label, placeholder, ref) => <TextField ref={ref} label={label} placeholder={placeholder} value={f[k]} onChange={edit(k)} maxLength={ROOM_MAX[k] + 20} error={tooLong(k) ?? (k === "industry" && empty ? "Fill in at least one box, for example the industry or the product." : undefined)} />;
  return (
    <form onSubmit={submit} className="rounded-md border border-border bg-surface p-4" data-testid={testId} noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        {field("industry", "Industry", "For example: Fintech", industryRef)}
        {field("product", "Product (yours or theirs)", "For example: ATM network")}
      </div>
      <TextArea
        ref={detailsRef}
        className="mt-3"
        label="About the product (optional)"
        placeholder="For example: cash withdrawals and deposits for a bank's ATMs, 24 microservices, nightly batch jobs, Kafka messaging"
        value={f.details}
        onChange={edit("details")}
        minHeight={96}
        error={tooLong("details")}
        counter={{ text: `${f.details.length.toLocaleString("en-US")}/${ROOM_MAX.details.toLocaleString("en-US")}`, over: f.details.length > ROOM_MAX.details }}
      />
      <VoiceInput label="Speak about the product" addLabel="Add to product details" showPrivacy={showPrivacy} onAppend={(t) => setF((x) => ({ ...x, details: joinSpoken(x.details, t) }))} onTypeInstead={() => detailsRef.current?.focus()} />
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {field("role", "Role", "For example: Senior Software Engineer")}
        {field("level", "Level (optional)", "For example: 8 years, senior")}
        {field("stack", "Tech stack (optional)", "For example: Java, Spring Boot, React")}
      </div>
      {admin ? (
        <Toggle
          className="mt-4"
          label="Use my “Your work” description"
          checked={useWork}
          onChange={setUseWork}
          helper={admin.hasWork ? "Adds the work you described in Sample stories. Only admins have this, and only you see your talks." : "Describe your work in Sample stories → Your work first. Only admins have this."}
        />
      ) : null}
      <div className="mt-3">{field("name", "Room name (optional)", "For example: ATM team")}</div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="submit" loading={busy} loadingLabel="Saving…" disabled={over}>
          {submitLabel}
        </Button>
        {onCancel ? (
          <Button variant="text" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        ) : null}
      </div>
      {error ? <ErrorAlert error={error} onRetry={() => submit({ preventDefault() {} })} onDismiss={() => setError(null)} compact className="mt-3" /> : null}
    </form>
  );
}
