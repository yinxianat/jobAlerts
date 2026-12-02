/**
 * Report a client crash to /api/client-error. Adapted from AhaReading
 * src/lib/client/report-error.js on 2026-11-27. Never throws, never awaited,
 * and sends only capped text (Brief v1 change 37: message 500, stack 4,000).
 * @param {unknown} error
 * @param {{kind?:"render"|"unhandled"|"rejection"|"network"|"other", componentStack?:string, digest?:string, source?:string}} [extra]
 */
export function reportClientError(error, extra = {}) {
  try {
    const err = error instanceof Error ? error : new Error(String(error));
    const body = JSON.stringify({
      message: String(err.message || "Unknown error").slice(0, 500),
      stack: err.stack ? String(err.stack).slice(0, 4000) : undefined,
      componentStack: extra.componentStack ? String(extra.componentStack).slice(0, 2000) : undefined,
      kind: extra.kind || "other",
      digest: typeof extra.digest === "string" ? extra.digest.slice(0, 100) : undefined,
      source: typeof extra.source === "string" ? extra.source.slice(0, 50) : undefined,
      url: typeof window !== "undefined" ? window.location.pathname : undefined,
    });
    fetch("/api/client-error", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true, credentials: "same-origin" }).catch(() => {});
  } catch {
    // reporting must never throw
  }
}
