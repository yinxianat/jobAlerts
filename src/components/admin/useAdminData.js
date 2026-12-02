"use client";
/**
 * Shared admin data helpers. Adapted from AhaReading
 * src/components/admin/useAdminData.js on 2026-11-27.
 */
import { useCallback, useEffect, useState } from "react";
import { api } from "#lib/client/api.js";
import { ErrorState } from "@/components/ui/Misc.js";

/**
 * A part of /api/admin/overview that failed on the server arrives as
 * `{error, message}` instead of its data (Promise.all with a .catch per part).
 * @param {unknown} part
 */
export const failed = (part) => part == null || (typeof part === "object" && !Array.isArray(part) && typeof part.error === "string");

/** Fetch an admin endpoint; tracks loading/error/updatedAt and supports refresh. */
export function useAdminData(path, { refreshMs = 0 } = {}) {
  const [state, setState] = useState({ status: "loading", data: null, error: null, updatedAt: 0 });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return undefined;
    const controller = new AbortController();
    api(path, { signal: controller.signal, timeoutMs: 30000 })
      .then((data) => setState({ status: "ready", data, error: null, updatedAt: Date.now() }))
      .catch((error) => {
        if (error.code !== "aborted") setState((s) => ({ ...s, status: "error", error }));
      });
    return () => controller.abort();
  }, [path, tick]);
  useEffect(() => {
    if (!refreshMs) return undefined;
    const id = setInterval(() => document.visibilityState === "visible" && setTick((t) => t + 1), refreshMs);
    return () => clearInterval(id);
  }, [refreshMs]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, refresh };
}

/** Register a tab's refresh with the portal header (Refresh button + "Updated" time). */
export function useRegister(registerRefresh, refresh, updatedAt) {
  useEffect(() => registerRefresh(refresh, updatedAt), [registerRefresh, refresh, updatedAt]);
}

export function Section({ title, children, id, actions }) {
  return (
    <section className="mt-6" id={id} aria-labelledby={id ? `${id}-h` : undefined}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={id ? `${id}-h` : undefined} className="text-[18px] font-semibold">
          {title}
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function PartError({ onRetry, title = "This section couldn't be loaded." }) {
  return <ErrorState title={title} error={{ code: "unavailable" }} onRetry={onRetry} />;
}

/** First array found under any of `keys` (admin responses vary by route). */
export function pickList(data, keys) {
  if (Array.isArray(data)) return data;
  for (const k of keys) if (Array.isArray(data?.[k])) return data[k];
  return [];
}
