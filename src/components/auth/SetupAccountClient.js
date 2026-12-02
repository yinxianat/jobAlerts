"use client";
/**
 * /setup-account (UX §5.3): needs the setup grant from /verify.
 * GET /api/auth/setup-account → {email, suggestedUsername, expiresAt};
 * live username availability with suggestions; password rules; then
 * POST /api/auth/setup-account → full session → onboarding.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { announceAuthChange } from "#lib/client/account-switch.js";
import { describeError } from "#lib/client/errors.js";
import { usernameProblem, passwordProblem } from "#lib/client/validate.js";
import { afterSetupPath } from "#lib/client/auth.js";
import { TextField } from "@/components/ui/Field.js";
import Button from "@/components/ui/Button.js";
import Alert from "@/components/ui/Alert.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { Skeleton } from "@/components/ui/Misc.js";
import { PasswordField } from "./parts.js";

const USERNAME_HELP = "3–30 characters: letters, numbers, dot, dash, underscore. You'll use it to sign in.";

function TimedOut() {
  return (
    <div>
      <h1 className="text-[24px] font-semibold">Choose your username and password</h1>
      <Alert tone="danger" className="mt-4" action={{ label: "Verify again", href: "/register" }}>
        This setup link timed out.
      </Alert>
    </div>
  );
}

export default function SetupAccountClient() {
  const router = useRouter();
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [availability, setAvailability] = useState(null); // {available, suggestions} | "checking"
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const checkSeq = useRef(0);

  useEffect(() => {
    api("/api/auth/setup-account", { redirectOn401: false })
      .then((d) => {
        setInfo(d || {});
        if (d?.suggestedUsername) setUsername(d.suggestedUsername);
      })
      .catch(setLoadError);
  }, [attempt]);

  // Debounced availability check (rate-limited server-side; only for valid names).
  useEffect(() => {
    if (!info) return undefined;
    const name = username.trim();
    if (usernameProblem(name)) {
      queueMicrotask(() => setAvailability(null));
      return undefined;
    }
    const seq = ++checkSeq.current;
    const t = setTimeout(() => {
      setAvailability("checking");
      api(`/api/auth/username-available?u=${encodeURIComponent(name)}`, { redirectOn401: false })
        .then((r) => seq === checkSeq.current && setAvailability({ available: Boolean(r?.available), suggestions: r?.suggestions || [] }))
        .catch(() => seq === checkSeq.current && setAvailability(null));
    }, 500);
    return () => clearTimeout(t);
  }, [username, info]);

  async function submit(e) {
    e.preventDefault();
    const next = {
      username: usernameProblem(username),
      password: passwordProblem(password, { username, email: info?.email }),
    };
    setErrors(next);
    setFormError(null);
    if (next.username || next.password) return;
    setBusy(true);
    try {
      const res = await api("/api/auth/setup-account", { method: "POST", body: { username: username.trim(), password }, redirectOn401: false });
      announceAuthChange("login", { userId: res?.user?.id });
      router.replace(afterSetupPath(res?.user));
    } catch (err) {
      setBusy(false);
      if (err.code === "username_taken") {
        setAvailability({ available: false, suggestions: err.data?.suggestions || [] });
        setErrors({ username: describeError(err).message });
      } else if (err.field === "username" || err.field === "password") {
        setErrors({ [err.field]: err.message || describeError(err).message });
      } else {
        setFormError(err);
      }
    }
  }

  if (loadError) {
    if (loadError.code === "unauthenticated" || loadError.status === 401 || loadError.status === 403) return <TimedOut />;
    return <ErrorAlert error={loadError} onRetry={() => setAttempt((a) => a + 1)} />;
  }
  if (!info) return <Skeleton lines={5} height={20} label="Loading" />;
  if (formError && (formError.code === "unauthenticated" || formError.status === 401)) return <TimedOut />;

  const taken = availability && availability !== "checking" && !availability.available;
  const sugg = taken ? availability.suggestions.slice(0, 2) : [];
  let usernameError = errors.username || null;
  if (!usernameError && taken) usernameError = describeError({ code: "username_taken", data: { suggestions: sugg } }).message;
  let helper = USERNAME_HELP;
  if (availability === "checking") helper = "Checking…";
  else if (availability?.available) helper = "✓ Available. " + USERNAME_HELP;

  return (
    <form onSubmit={submit} noValidate>
      <h1 className="text-[24px] font-semibold">Choose your username and password</h1>
      {info.email ? (
        <p className="mt-2 text-muted break-anywhere">
          For <strong className="text-text">{info.email}</strong>
        </p>
      ) : null}
      <TextField
        className="mt-5"
        label="Username"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={30}
        value={username}
        onChange={(e) => {
          setUsername(e.target.value);
          setErrors((x) => ({ ...x, username: null }));
        }}
        error={usernameError}
        helper={helper}
      />
      {sugg.length ? (
        <div className="mt-2 flex flex-wrap gap-2" aria-label="Suggested usernames">
          {sugg.map((s) => (
            <Button key={s} variant="secondary" onClick={() => setUsername(s)}>
              Use {s}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="mt-4">
        <PasswordField
          label="Password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setErrors((x) => ({ ...x, password: null }));
          }}
          error={errors.password}
          helper="At least 10 characters."
          showStrength
          autoComplete="new-password"
        />
      </div>
      {formError ? (
        <ErrorAlert error={formError} context="setup" onRetry={() => submit({ preventDefault() {} })} handlers={{ verify_again: "/register" }} className="mt-4" />
      ) : null}
      <Button type="submit" fullWidth className="mt-5" loading={busy}>
        Create account
      </Button>
    </form>
  );
}
