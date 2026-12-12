"use client";
/**
 * "AI story coach" on/off, ON by default (owner decision 2026-12-10). When on, saving a story opens it with
 * the coach already drafting (`?polish=1`), so nobody has to catch a toast to get the coach. Kept per device in
 * localStorage, like the sidebar state: it is a convenience, not a security setting. The AI spend cap and
 * the polish limits still apply on the server, and users with no AI budget never see the coach.
 */
import { useStoredState } from "#lib/client/hooks.js";
import { useUser } from "@/components/app/UserContext.js";

/** @returns {{available:boolean, on:boolean, setOn:(v:boolean) => void, auto:boolean}} */
export function useStoryCoachPref() {
  const { aiUsage } = useUser();
  const [value, setValue] = useStoredState("cp.storyCoach", "on");
  const available = Number(aiUsage?.budgetCents) > 0 && aiUsage?.configured !== false;
  const on = value !== "off";
  return { available, on, setOn: (v) => setValue(v ? "on" : "off"), auto: available && on };
}
