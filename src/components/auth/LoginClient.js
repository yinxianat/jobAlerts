"use client";
/**
 * /login (UX §5.4). `next` is passed through to the server, which
 * validates it again (Brief v1 change 13). "Create an account" is hidden
 * when GET /api/auth/config says registration is closed.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { announceAuthChange } from "#lib/client/account-switch.js";
import { sanitizeNext, safeNextPath } from "#lib/client/next-path.js";
import { TextField } from "@/components/ui/Field.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { PasswordField } from "./parts.js";

/**
 * @param {{next?:string, reason?:string}} props
 */
export default function LoginClient({ next, reason }) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const pwRef = useRef(null);
  const safeNext = safeNextPath(next);

  useEffect(() => {
    api("/api/auth/config", { redirectOn401: false })
      .then((c) => setRegistrationOpen(c?.registrationOpen !== false))
      .catch(() => setRegistrationOpen(false));
  }, []);

  async function submit(e) {
    e.preventDefault();
    setError(null);
    if (!identifier.trim() || !password) {
      setError({ code: "invalid_input", message: "Enter your username or email and your password." });
      return;
    }
    setBusy(true);
    try {
      const res = await api("/api/auth/login", { method: "POST", body: { identifier: identifier.trim(), password, ...(safeNext ? { next: safeNext } : {}) }, redirectOn401: false });
      announceAuthChange("login", { userId: res?.user?.id });
      router.replace(sanitizeNext(res?.next || safeNext));
    } catch (err) {
      setError(err);
      setPassword("");
      setBusy(false);
      pwRef.current?.focus();
    }
  }

  const resetHref = "/forgot";
  return (
    <form onSubmit={submit} noValidate>
      <h1 className="text-[24px] font-semibold">Sign in</h1>
      {reason === "expired" ? (
        <Alert tone="info" className="mt-4">
          Your session ended. Sign in again.
        </Alert>
      ) : null}
      <TextField
        className="mt-5"
        label="Username or email"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        value={identifier}
        onChange={(e) => setIdentifier(e.target.value)}
        maxLength={254}
      />
      <div className="mt-4">
        <PasswordField ref={pwRef} label="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
      </div>
      {error ? (
        <ErrorAlert
          error={error}
          context="login"
          onRetry={() => submit({ preventDefault() {} })}
          handlers={{ reset_password: resetHref }}
          extraActions={error.code === "invalid_credentials" ? [{ label: "Reset your password", href: resetHref }] : []}
          className="mt-4"
        />
      ) : null}
      <Button type="submit" fullWidth className="mt-5" loading={busy}>
        Sign in
      </Button>
      <div className="mt-4 flex flex-wrap justify-between gap-2 text-[15px]">
        <Link href={resetHref} className="inline-flex min-h-[44px] items-center">
          Forgot password?
        </Link>
        {registrationOpen ? (
          <Link href="/register" className="inline-flex min-h-[44px] items-center">
            Create an account
          </Link>
        ) : null}
      </div>
    </form>
  );
}
