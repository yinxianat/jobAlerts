"use client";
/**
 * Small React hooks shared across pages. Adapted from AhaReading
 * src/lib/client/hooks.js on 2026-11-27, plus `useApi` (load/error/refresh
 * for one GET) and `useNow`.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api } from "./api.js";

function subscribeOnline(callback) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

/** @returns {boolean} navigator.onLine, live; true during SSR */
export function useOnline() {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

/**
 * @param {string} query CSS media query
 * @param {boolean} [serverValue]
 * @returns {boolean}
 */
export function useMediaQuery(query, serverValue = false) {
  const subscribe = useCallback(
    (callback) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", callback);
      return () => mql.removeEventListener("change", callback);
    },
    [query]
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => serverValue);
}

/**
 * Seconds remaining until a deadline, ticking every 250 ms.
 * @param {number|null} seconds start value; null/0 = inactive
 * @param {any} [resetKey] change to restart from `seconds`
 * @returns {number}
 */
export function useCountdown(seconds, resetKey) {
  const [deadline, setDeadline] = useState(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!seconds || seconds <= 0) {
      queueMicrotask(() => setDeadline(null));
      return undefined;
    }
    const end = Date.now() + seconds * 1000;
    queueMicrotask(() => {
      setDeadline(end);
      setNow(Date.now());
    });
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= end) clearInterval(id);
    }, 250);
    return () => clearInterval(id);
  }, [seconds, resetKey]);
  if (!deadline) return seconds > 0 ? seconds : 0;
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

/**
 * A clock value that updates every `ms` (for "2 min ago" labels).
 * @param {number} [ms]
 * @returns {number}
 */
export function useNow(ms = 60000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/**
 * Load one GET endpoint. Keeps the last good data while refreshing, so a
 * failed refresh shows an inline error above stale data instead of a blank.
 * @param {string|null} path null = don't load
 * @param {{timeoutMs?:number}} [options]
 * @returns {{status:"loading"|"ready"|"error", data:any, error:any, refresh:() => void, setData:(fn:any) => void}}
 */
export function useApi(path, { timeoutMs = 20000 } = {}) {
  const [state, setState] = useState({ status: "loading", data: null, error: null });
  const [tick, setTick] = useState(0);
  const lastPath = useRef(path);
  useEffect(() => {
    if (!path) return undefined;
    const controller = new AbortController();
    if (lastPath.current !== path) {
      lastPath.current = path;
      queueMicrotask(() => setState((s) => ({ ...s, status: "loading" })));
    }
    api(path, { signal: controller.signal, timeoutMs })
      .then((data) => setState({ status: "ready", data, error: null }))
      .catch((error) => {
        if (error.code !== "aborted") setState((s) => ({ ...s, status: "error", error }));
      });
    return () => controller.abort();
  }, [path, tick, timeoutMs]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  const setData = useCallback((fn) => setState((s) => ({ ...s, data: typeof fn === "function" ? fn(s.data) : fn })), []);
  return { ...state, refresh, setData };
}

/**
 * A string kept in localStorage (per-viewer conveniences only).
 * @param {string} key
 * @param {string} initial
 * @returns {[string, (v:string) => void]}
 */
export function useStoredState(key, initial) {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    let stored = null;
    try {
      stored = localStorage.getItem(key);
    } catch {
      stored = null;
    }
    if (stored !== null) queueMicrotask(() => setValue(stored));
  }, [key]);
  const update = useCallback(
    (v) => {
      setValue(v);
      try {
        localStorage.setItem(key, v);
      } catch {
        // storage blocked: keep the in-memory value
      }
    },
    [key]
  );
  return [value, update];
}
