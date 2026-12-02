/** Adapted from AhaReading src/app/api/client-error/route.js on 2026-11-27 (caps per Brief v1 change 37). */
import { parseJsonBody, badRequest, rateLimited, clientIp, requireSameOrigin } from "#lib/http.js";
import { checkRateLimit } from "#lib/rate-limit.js";
import { logger } from "#lib/logger.js";
import { redact } from "#lib/redact.js";
import { CLIENT_ERROR_MESSAGE_MAX, CLIENT_ERROR_STACK_MAX } from "#lib/limits.js";

// Constant log messages per kind keep fingerprints stable (Leeway rule 39).
const KINDS = {
  render: "Client render error",
  unhandled: "Client unhandled error",
  rejection: "Client unhandled promise rejection",
  network: "Client network error",
  other: "Client error reported",
};

function capped(value, max) {
  return typeof value === "string" && value.length > 0 ? redact(value.slice(0, max)) : undefined;
}

// Path only: query strings can carry tokens (/verify?token=...).
function pathOf(value) {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value, "http://x");
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url.pathname.slice(0, 300);
  } catch {
    return undefined;
  }
}

/**
 * POST {message, stack?, componentStack?, url?, kind?, source?, digest?} -> 204.
 * Unauthenticated, so: same-origin only, 10/min per IP and 300/min app-wide, capped
 * (message 500, stack 4,000), redacted, logged with source "client" (never alerts). Never 500.
 */
export async function POST(request) {
  try {
    const blocked = requireSameOrigin(request);
    if (blocked) return blocked;
    const limit = checkRateLimit(`client-error:ip:${clientIp(request)}`, { maxRequests: 10, windowMs: 60_000 });
    if (!limit.allowed) return rateLimited(limit.retryAfter);
    const appWide = checkRateLimit("client-error:global", { maxRequests: 300, windowMs: 60_000 });
    if (!appWide.allowed) return rateLimited(appWide.retryAfter);

    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the error report as a JSON object.");
    const d = body.data;
    const kind = Object.hasOwn(KINDS, d.kind) ? d.kind : typeof d.source === "string" && d.source ? "render" : "other";
    await logger.error("client", KINDS[kind], {
      message: capped(d.message, CLIENT_ERROR_MESSAGE_MAX),
      stack: capped(d.stack, CLIENT_ERROR_STACK_MAX),
      componentStack: capped(d.componentStack, 1000),
      source: capped(d.source, 50),
      digest: capped(d.digest, 100),
      path: pathOf(d.url),
      userAgent: capped(request.headers.get("user-agent"), 200),
    });
  } catch {
    // Swallowed by design; the logger already fell back to stderr if it could.
  }
  return new Response(null, { status: 204 });
}
