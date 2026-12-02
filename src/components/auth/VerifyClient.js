"use client";
/**
 * /verify (UX §5.2): with a token in the URL it shows a "Confirm my email"
 * button and POSTs only when the person clicks it (R2-22, SEC-R1-4: mail
 * scanners that run JavaScript must not consume the one-time token);
 * otherwise it shows the code entry. All the error states name the fix and
 * offer the way out.
 */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { announceAuthChange } from "#lib/client/account-switch.js";
import { describeError } from "#lib/client/errors.js";
import { verifyRequestBody, resendRequestBody } from "#lib/client/auth.js";
import { emailProblem } from "#lib/client/validate.js";
import { safeNextPath } from "#lib/client/next-path.js";
import { TextField } from "@/components/ui/Field.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { DevBox } from "@/components/ui/Misc.js";
import { CodeInput } from "./parts.js";

// A one-time token is posted at most once per page, even on a double click.
const posted = new Set();

function destination(res) {
  if (res?.needsSetup) return "/setup-account";
  const safe = safeNextPath(res?.next);
  return safe || (res?.next === "/setup-account" ? "/setup-account" : "/today");
}

/**
 * @param {{token?:string, purpose:"VERIFY_EMAIL"|"INVITE", email?:string}} props
 */
export default function VerifyClient({ token, purpose, email: initialEmail = "" }) {
  const router = useRouter();
  const [mode, setMode] = useState(token ? "confirm" : "code");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(null);
  const started = useRef(false);

  async function confirmLink() {
    if (!token || started.current || posted.has(token)) return;
    started.current = true;
    posted.add(token);
    setBusy(true);
    try {
      const res = await api("/api/auth/verify", { method: "POST", body: verifyRequestBody({ purpose, token }) });
      announceAuthChange("login", { userId: res?.user?.id });
      router.replace(destination(res));
    } catch (err) {
      setError(err);
      setMode("failed");
      setBusy(false);
    }
  }

  async function submitCode(e) {
    e?.preventDefault();
    setError(null);
    const problem = emailProblem(email);
    if (problem) return setError({ code: "invalid_input", message: problem, field: "email" });
    if (code.length !== 6) return setError({ code: "invalid_input", message: "Enter all 6 digits.", field: "code" });
    setBusy(true);
    try {
      const res = await api("/api/auth/verify", { method: "POST", body: verifyRequestBody({ purpose, email, code }) });
      announceAuthChange("login", { userId: res?.user?.id });
      router.replace(destination(res));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  async function sendNew() {
    const problem = emailProblem(email);
    if (problem) {
      setMode("code");
      setError({ code: "invalid_input", message: "Enter your email, then send a new code.", field: "email" });
      return;
    }
    setBusy(true);
    try {
      const res = await api("/api/auth/resend", { method: "POST", body: resendRequestBody({ email, purpose }) });
      setResent(res || {});
      setError(null);
      setCode("");
      setMode("code");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (mode === "confirm") {
    return (
      <div>
        <h1 className="text-[24px] font-semibold">{purpose === "INVITE" ? "Accept your invite" : "Verify your email"}</h1>
        <p className="mt-3">{purpose === "INVITE" ? "Confirm your email to set up your CareerPlans account." : "One more step: confirm this is your email address."}</p>
        <Button fullWidth className="mt-5" loading={busy} onClick={confirmLink}>
          Confirm my email
        </Button>
        {busy ? (
          <p role="status" className="mt-3 text-muted">
            Verifying your email…
          </p>
        ) : null}
      </div>
    );
  }

  const handlers = { new_link: sendNew, new_code: sendNew };

  if (mode === "failed") {
    const view = describeError(error, "verify");
    return (
      <div>
        <h1 className="text-[24px] font-semibold">Verify your email</h1>
        {view.recovery === "new_link" && !email ? (
          <Alert tone="danger" className="mt-4">
            <p>{view.message}</p>
            <TextField className="mt-3" label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <Button className="mt-3" variant="secondary" loading={busy} onClick={sendNew}>
              Send a new one
            </Button>
          </Alert>
        ) : (
          <ErrorAlert error={error} context="verify" handlers={handlers} onRetry={() => window.location.reload()} className="mt-4" />
        )}
        <Button variant="text" className="mt-3" onClick={() => setMode("code")}>
          Enter the code instead
        </Button>
      </div>
    );
  }

  const fieldErr = error?.field === "code" || (error?.code === "code_invalid" && error?.data?.attemptsLeft !== 0) ? describeError(error, "code").message : null;
  const emailErr = error?.field === "email" ? error.message : null;
  const showAlert = error && !fieldErr && !emailErr;
  return (
    <form onSubmit={submitCode} noValidate>
      <h1 className="text-[24px] font-semibold">{purpose === "INVITE" ? "Accept your invite" : "Verify your email"}</h1>
      {resent ? (
        <p className="mt-3" role="status">
          We sent a new link and code to <strong className="break-anywhere">{email}</strong>. They expire in {resent.expiresInMinutes || 30} minutes.
        </p>
      ) : null}
      <TextField className="mt-5" label="Email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={emailErr} />
      <div className="mt-4">
        <CodeInput value={code} onChange={setCode} error={fieldErr} />
      </div>
      {showAlert ? <ErrorAlert error={error} context="code" handlers={handlers} onRetry={submitCode} className="mt-4" /> : null}
      <Button type="submit" fullWidth className="mt-5" loading={busy}>
        Verify
      </Button>
      <Button variant="text" className="mt-2" onClick={sendNew} disabled={busy}>
        Send a new code
      </Button>
      {resent ? <DevBox devLink={resent.devLink} devCode={resent.devCode} /> : null}
    </form>
  );
}
