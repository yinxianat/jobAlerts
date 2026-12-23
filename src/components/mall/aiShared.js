"use client";
/**
 * Small pieces shared by the Skill Mall's AI pages (Job prep, 2026-12-18): whether AI can run for this user, the
 * message when it can't, the admin's note about a worker that isn't picking up jobs, polling while a background
 * job writes, and joining spoken words onto typed text.
 */
import { useEffect, useRef } from "react";
import { api } from "#lib/client/api.js";
import { useUser } from "@/components/app/UserContext.js";

/** While a job is running: check every 3 s, for at most 7 minutes (the job itself stops at about 5). */
export const POLL_MS = 3000;
export const POLL_MAX_MS = 7 * 60 * 1000;

/** Spoken words go after what was typed, with one space. */
export const joinSpoken = (typed, spoken) => (String(typed ?? "").trim() ? `${String(typed).trimEnd()} ${spoken.trim()}` : spoken.trim());

/** @returns {{canAi:boolean, notConfigured:boolean, isAdmin:boolean}} */
export function useAiAccess() {
  const { aiUsage, user } = useUser();
  const notConfigured = aiUsage?.configured === false;
  return { canAi: Boolean(aiUsage) && Number(aiUsage.budgetCents) > 0 && !notConfigured, notConfigured, isAdmin: Boolean(user?.isAdmin) };
}

/** Why AI can't run, with what to do about it. */
export function NoAi({ testId = "no-ai" }) {
  const { notConfigured, isAdmin } = useAiAccess();
  return (
    <p className="mt-2 text-[15px] text-muted" data-testid={testId}>
      {notConfigured
        ? isAdmin
          ? "AI isn't set up on this server yet. Add ANTHROPIC_API_KEY to both Railway services, then redeploy."
          : "AI isn't set up on this server yet. The administrator needs to add the Anthropic API key."
        : isAdmin
          ? "Your AI budget is $0 a day. Open Admin → Users and set your budget."
          : "AI help isn't available on your account today. Your saved preps still work."}
    </p>
  );
}

/** For admins waiting on a queued job: why the worker may not have started it. */
export function workerNoteFor(w) {
  if (!w) return null;
  // The web service runs Skill Mall AI jobs on its own (src/lib/jobs/inline-runner.js). Here the task is still
  // "starting", which means the web service's inline runner hasn't picked it up yet (busy on another job, or the
  // web process restarted). The standalone worker's state is still useful context for admins but doesn't block
  // Skill Mall anymore.
  if (w.state === "never_seen") return "The web service runs Skill Mall jobs itself, so this should start in a minute. (The standalone worker service on Railway has never checked in, so the 06:00 run and source checks aren't running — fix that separately.)";
  if (w.state === "stale") return `The web service runs Skill Mall jobs itself, so this should start in a minute. (The standalone worker on Railway last checked in ${Math.max(1, Math.round((w.ageMs ?? 0) / 60000))} minutes ago, so the 06:00 run and source checks aren't running — restart that worker separately.)`;
  if (w.state === "waiting_for_migrations") return "The standalone worker is waiting for a database update. The web service still runs Skill Mall jobs, so this should start soon.";
  if (w.state === "ok") return "The web service is busy with other Skill Mall jobs. Give it a minute.";
  return null;
}

/**
 * Poll `path` every 3 s while `working`, handing each answer to `onData`; calls `onGaveUp` after 7 minutes. A
 * dropped poll is not a failure (the job keeps running on the server): it checks again. `round` restarts it.
 */
export function usePollWhileWorking({ path, working, round = 0, onData, onGaveUp }) {
  const handlers = useRef({ onData, onGaveUp });
  useEffect(() => {
    handlers.current = { onData, onGaveUp };
  });
  useEffect(() => {
    if (!working) return undefined;
    let stop = false;
    let timer;
    const began = Date.now();
    const tick = async () => {
      if (stop) return;
      if (Date.now() - began > POLL_MAX_MS) {
        handlers.current.onGaveUp?.();
        return;
      }
      try {
        const res = await api(path, { redirectOn401: false });
        if (stop) return;
        if (handlers.current.onData?.(res) === "done") return;
      } catch {
        // Check again.
      }
      timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [working, round, path]);
}
