"use client";
/**
 * /reset (UX §5.5): new password twice, with the link token or email + code.
 * Success: "Password changed. You've been signed out of other devices." → Skill Mall.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { announceAuthChange } from "#lib/client/account-switch.js";
import { resetRequestBody } from "#lib/client/auth.js";
import { emailProblem, passwordProblem } from "#lib/client/validate.js";
import { describeError } from "#lib/client/errors.js";
import { TextField } from "@/components/ui/Field.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { CodeInput, PasswordField } from "./parts.js";

/** @param {{token?:string, email?:string}} props */
export default function ResetClient({ token, email: initialEmail = "" }) {
  const router = useRouter();
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e) {
    e.preventDefault();
    const next = {
      email: token ? null : emailProblem(email),
      code: token || code.length === 6 ? null : "Enter all 6 digits.",
      pw: passwordProblem(pw, { email }),
      pw2: pw && pw2 !== pw ? "The two passwords don't match." : null,
    };
    setErrors(next);
    setError(null);
    if (Object.values(next).some(Boolean)) return;
    setBusy(true);
    try {
      const res = await api("/api/auth/reset", { method: "POST", body: resetRequestBody({ token, email, code, password: pw }), redirectOn401: false });
      // The reset signs this browser in (a new session): other tabs must re-check who they show (R2-14).
      announceAuthChange("login", { userId: res?.user?.id });
      setDone(true);
    } catch (err) {
      if (err.field === "password") setErrors({ pw: err.message || describeError(err).message });
      else if (err.code === "code_invalid" && err.data?.attemptsLeft !== 0) setErrors({ code: describeError(err, "code").message });
      else setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div>
        <h1 className="text-[24px] font-semibold">Password changed</h1>
        <Alert tone="success" className="mt-4" action={{ label: "Go to Skill Mall", onClick: () => router.replace("/mall") }}>
          Password changed. You&apos;ve been signed out of other devices.
        </Alert>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate>
      <h1 className="text-[24px] font-semibold">Choose a new password</h1>
      {!token ? (
        <>
          <TextField className="mt-5" label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
          <div className="mt-4">
            <CodeInput value={code} onChange={setCode} error={errors.code} />
          </div>
        </>
      ) : null}
      <div className="mt-4">
        <PasswordField label="New password" value={pw} onChange={(e) => setPw(e.target.value)} error={errors.pw} helper="At least 10 characters." showStrength autoComplete="new-password" />
      </div>
      <div className="mt-4">
        <PasswordField label="New password again" name="password2" value={pw2} onChange={(e) => setPw2(e.target.value)} error={errors.pw2} autoComplete="new-password" />
      </div>
      {error ? (
        <ErrorAlert error={error} context={token ? "reset" : "code"} onRetry={() => submit({ preventDefault() {} })} handlers={{ new_link: "/forgot", new_code: "/forgot" }} className="mt-4" />
      ) : null}
      <Button type="submit" fullWidth className="mt-5" loading={busy}>
        Change password
      </Button>
    </form>
  );
}
