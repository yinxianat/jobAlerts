/**
 * Per-request nonce Content-Security-Policy (Brief V1-27, SEC-P2-15). Owner: Frontend.
 *
 * Next 16 renamed `middleware.js` to `proxy.js` (node_modules/next/dist/docs/01-app/
 * 03-api-reference/03-file-conventions/proxy.md, read 2026-12-08); this is that file.
 * Pattern from node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md:
 * the proxy sets the CSP on the request too, Next reads the `'nonce-…'` from it while
 * rendering and puts it on its own scripts. The root layout reads `x-nonce`, which makes
 * every page dynamically rendered (a static page has no request and so no nonce).
 *
 * - script-src: no 'unsafe-inline'. 'nonce-…' + 'strict-dynamic' (scripts Next loads from
 *   a nonced script are trusted); 'unsafe-eval' only under `next dev` (React's dev
 *   error overlays). 'self' is kept as a fallback for browsers without CSP3.
 * - style-src keeps 'unsafe-inline' (styles only): React renders `style={…}` props as
 *   inline style attributes in the server HTML, which a nonce can't cover, and `next dev`
 *   injects <style> tags. A nonce must not be added here, because browsers ignore
 *   'unsafe-inline' when a nonce is present.
 * - img-src has no remote hosts: no images or favicons from research URLs (V1-27).
 * API routes and static files don't pass through here; next.config.mjs gives /api/* a
 * locked-down static CSP and keeps the other security headers for every path.
 */
import { NextResponse } from "next/server";

/** A fresh 128-bit nonce, base64. */
export function makeNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/**
 * The page CSP for one request.
 * @param {string} nonce
 * @param {{dev?:boolean}} [options]
 * @returns {string}
 */
export function buildCsp(nonce, { dev = false } = {}) {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

export function proxy(request) {
  const nonce = makeNonce();
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV === "development" });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: not API routes, build assets, image optimisation or static files.
      source: "/((?!api/|_next/static|_next/image|favicon\\.ico|robots\\.txt|.*\\.(?:png|svg|ico|webmanifest|txt)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
