"use client";
/**
 * /register (UX §5.1): email → verification email, or the "registration
 * closed" state. R2-18 (SEC-R1-2): the UI learns that registration is
 * closed only from GET /api/auth/config; register itself answers the same
 * generic 200 to everyone, so the response never reveals anything.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "#lib/client/api.js";
import { emailProblem } from "#lib/client/validate.js";
import { resendRequestBody } from "#lib/client/auth.js";
import { useMediaQuery } from "#lib/client/hooks.js";
import { TextField } from "@/components/ui/Field.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { DevBox } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import { ResendLine } from "./parts.js";

function Closed() {
  return (
    <div>
      <h1 className="text-[24px] font-semibold">Create your CareerPlans account</h1>
      <Alert tone="info" className="mt-4" action={{ label: "Sign in", href: "/login" }}>
        Registration is closed right now. If you were invited, use the link in your invite email.
      </Alert>
    </div>
  );
}

export default function RegisterClient() {
  const [email, setEmail] = useState("");
  const [fieldError, setFieldError] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);
  const [closed, setClosed] = useState(false);
  const [resendKey, setResendKey] = useState(0);
  const phone = useMediaQuery("(pointer: coarse)");
  const { toast } = useToast();

  useEffect(() => {
    api("/api/auth/config", { redirectOn401: false })
      .then((c) => c?.registrationOpen === false && setClosed(true))
      .catch(() => {});
  }, []);

  async function submit(e) {
    e.preventDefault();
    const problem = emailProblem(email);
    setFieldError(problem);
    setError(null);
    if (problem) return;
    setBusy(true);
    try {
      const res = await api("/api/auth/register", { method: "POST", body: { email: email.trim() } });
      setSent({ ...res, email: email.trim() });
    } catch (err) {
      if (err.field === "email") setFieldError(err.message || "Add an @ and a domain, like name@example.com.");
      else setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    try {
      const res = await api("/api/auth/resend", { method: "POST", body: resendRequestBody({ email: sent.email, purpose: sent.purpose || "VERIFY_EMAIL" }) });
      setSent((s) => ({ ...s, ...res }));
      setResendKey((k) => k + 1);
      toast({ message: "Sent again. Check your inbox." });
    } catch (err) {
      setError(err);
    }
  }

  if (closed) return <Closed />;

  if (sent) {
    const minutes = sent.expiresInMinutes || 30;
    const purpose = sent.purpose || "VERIFY_EMAIL";
    return (
      <div>
        <h1 className="text-[24px] font-semibold">Check your inbox</h1>
        <p className="mt-3" role="status">
          Check your inbox. We sent a link and a {sent.codeLength || 6}-digit code to <strong className="break-anywhere">{sent.email}</strong>. They expire in {minutes} minutes.
        </p>
        <div className="mt-4 flex flex-col gap-2">
          {phone ? (
            <Button href="mailto:" variant="secondary">
              Open email app
            </Button>
          ) : null}
          <Button href={`/verify?purpose=${encodeURIComponent(purpose)}&email=${encodeURIComponent(sent.email)}`} variant="primary">
            Enter the code
          </Button>
        </div>
        <ResendLine onResend={resend} resetKey={resendKey} />
        {error ? <ErrorAlert error={error} context="register" onRetry={resend} className="mt-3" /> : null}
        <DevBox devLink={sent.devLink} devCode={sent.devCode} />
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate>
      <h1 className="text-[24px] font-semibold">Create your CareerPlans account</h1>
      <TextField
        className="mt-5"
        label="Email"
        type="email"
        autoComplete="email"
        inputMode="email"
        maxLength={254}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={fieldError}
      />
      {error ? <ErrorAlert error={error} context="register" onRetry={() => submit({ preventDefault() {} })} className="mt-4" /> : null}
      <Button type="submit" fullWidth className="mt-5" loading={busy}>
        Send verification email
      </Button>
      <p className="mt-4 text-[15px] text-muted">
        Already have an account? <Link href="/login">Sign in</Link>
      </p>
    </form>
  );
}
