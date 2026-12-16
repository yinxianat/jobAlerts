"use client";
/**
 * Client-side session gate for every signed-in page: GET /api/auth/me, then
 * /login?next=… on 401. Adapted from AhaReading
 * src/components/app/AuthGuard.js on 2026-11-27 (no offline cache, no
 * onboarding gate: the contract has no "onboarded" field, see the report).
 *
 * R2-14: re-reads /api/auth/me on focus/visibility (throttled) and on a
 * "cp-auth" broadcast from another tab; a different account reloads the
 * page, a lost session goes to sign in. Stale data is hidden meanwhile.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "#lib/client/api.js";
import { loginUrl } from "#lib/client/next-path.js";
import { AUTH_CHANNEL, decideAccountCheck, recheckDue, rememberSwitch, takeSwitch } from "#lib/client/account-switch.js";
import { useToast } from "@/components/ui/Toast.js";
import { ErrorState, FullPageError, PageSpinner } from "@/components/ui/Misc.js";
import { UserContext } from "./UserContext.js";

/**
 * @param {{children:any, adminOnly?:boolean}} props
 */
export default function AuthGuard({ children, adminOnly = false }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState({ user: null, aiUsage: null });
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const { toast } = useToast();
  const userIdRef = useRef(null);
  const lastCheckRef = useRef(0);

  useEffect(() => {
    userIdRef.current = me.user?.id ?? null;
  }, [me.user]);

  // After a reload caused by an account switch, say who is signed in now.
  useEffect(() => {
    if (!me.user) return;
    const name = takeSwitch();
    if (name) toast({ message: `This browser is now signed in as ${name}.` });
  }, [me.user, toast]);

  useEffect(() => {
    let busy = false;
    async function recheck(force) {
      const now = Date.now();
      if (busy || !userIdRef.current || (!force && !recheckDue(lastCheckRef.current, now))) return;
      busy = true;
      lastCheckRef.current = now;
      let data = null;
      let err = null;
      try {
        data = await api("/api/auth/me", { redirectOn401: false, timeoutMs: 15000 });
      } catch (e) {
        err = e;
      }
      busy = false;
      const verdict = decideAccountCheck(userIdRef.current, data, err);
      if (verdict === "switched") {
        setLeaving(true);
        rememberSwitch(data.user.username || data.user.email || "another account");
        window.location.reload();
      } else if (verdict === "signed_out") {
        setLeaving(true);
        window.location.replace(loginUrl(window.location.pathname + window.location.search, { reason: "expired" }));
      }
    }
    const onFocus = () => recheck(false);
    const onVisible = () => document.visibilityState === "visible" && recheck(false);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    let channel = null;
    if (typeof BroadcastChannel === "function") {
      try {
        channel = new BroadcastChannel(AUTH_CHANNEL);
        channel.onmessage = () => recheck(true);
      } catch {
        channel = null;
      }
    }
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      channel?.close();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    api("/api/auth/me", { redirectOn401: false, timeoutMs: 15000 })
      .then((data) => {
        if (cancelled) return;
        if (!data?.user) throw Object.assign(new Error("no user"), { code: "server_error" });
        setMe({ user: data.user, aiUsage: data.aiUsage ?? data.user.aiUsage ?? null });
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err.code === "unauthenticated" || err.status === 401) {
          router.replace(loginUrl(window.location.pathname + window.location.search));
          return;
        }
        setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, router]);

  const setUser = useCallback((u) => setMe((m) => ({ ...m, user: { ...m.user, ...u } })), []);
  const refreshUser = useCallback(() => setAttempt((a) => a + 1), []);
  const value = useMemo(() => ({ user: me.user, aiUsage: me.aiUsage, setUser, refreshUser }), [me, setUser, refreshUser]);

  if (error && !me.user) {
    return (
      <main id="main" className="mx-auto max-w-[520px] px-4 py-16">
        <ErrorState title="We couldn't load your account." error={error} onRetry={() => setAttempt((a) => a + 1)} />
        <p className="mt-2 text-center">
          <a href={loginUrl(pathname)}>Go to sign in</a>
        </p>
      </main>
    );
  }
  if (!me.user) return <PageSpinner label="Loading your account…" />;
  if (leaving) return <PageSpinner label="Your account changed. Reloading…" />;
  if (adminOnly && !(me.user.isAdmin || me.user.role === "ADMIN")) {
    return (
      <UserContext.Provider value={value}>
        <main id="main">
          <FullPageError title="This area is for admins." body="Your account doesn't have admin access." primary={{ label: "Go to Skill Mall", href: "/mall" }} icon="shield" />
        </main>
      </UserContext.Provider>
    );
  }
  return <UserContext.Provider value={value}>{children}</UserContext.Provider>;
}
