/**
 * Next.js start hook for the web process (Brief v1 change 16): refuse to serve with an unsafe
 * production configuration. Skipped during `next build`, which legitimately runs without
 * production secrets (Leeway rule 3). Owner: Backend-Platform.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { assertSafeConfig } = await import("#lib/env.js");
  assertSafeConfig({ label: "web" });
}
