"use client";
/** /forgot (UX §5.5). Same answer whether or not the email has an account (Brief decision 8). */
import { useState } from "react";
import Link from "next/link";
import { api } from "#lib/client/api.js";
import { emailProblem } from "#lib/client/validate.js";
import { TextField } from "@/components/ui/Field.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { DevBox } from "@/components/ui/Misc.js";

export default function ForgotClient() {
  const [email, setEmail] = useState("");
  const [fieldError, setFieldError] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);

  async function submit(e) {
    e.preventDefault();
    const problem = emailProblem(email);
    setFieldError(problem);
    setError(null);
    if (problem) return;
    setBusy(true);
    try {
      const res = await api("/api/auth/forgot", { method: "POST", body: { email: email.trim() }, redirectOn401: false });
      setSent(res || {});
    } catch (err) {
      if (err.field === "email") setFieldError(err.message);
      else setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div>
        <h1 className="text-[24px] font-semibold">Reset your password</h1>
        <p className="mt-3" role="status">
          If that email has an account, a link is on its way. It expires in {sent.expiresInMinutes || 30} minutes.
        </p>
        <Button className="mt-4" fullWidth variant="secondary" href={`/reset?email=${encodeURIComponent(email.trim())}`}>
          Enter the code instead
        </Button>
        <p className="mt-4 text-[15px]">
          <Link href="/login">Back to sign in</Link>
        </p>
        <DevBox devLink={sent.devLink} devCode={sent.devCode} />
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate>
      <h1 className="text-[24px] font-semibold">Reset your password</h1>
      <p className="mt-2 text-muted">Enter your email and we&apos;ll send a reset link.</p>
      <TextField className="mt-5" label="Email" type="email" autoComplete="email" inputMode="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} error={fieldError} />
      {error ? <ErrorAlert error={error} context="register" onRetry={() => submit({ preventDefault() {} })} className="mt-4" /> : null}
      <Button type="submit" fullWidth className="mt-5" loading={busy}>
        Send reset link
      </Button>
      <p className="mt-4 text-[15px]">
        <Link href="/login">Back to sign in</Link>
      </p>
    </form>
  );
}
