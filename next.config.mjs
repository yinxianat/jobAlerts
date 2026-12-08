/**
 * Adapted from AhaReading next.config.mjs on 2026-11-27 (no service worker).
 * The page Content-Security-Policy is per request, with a nonce, in src/proxy.js (V1-27).
 * Here: the other security headers for every path, and a locked-down static CSP for
 * /api/* (JSON only; no scripts, styles or frames).
 */
/** @type {import('next').NextConfig} */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // HTTPS-only once deployed; never sent by `next dev`, which serves plain http://localhost.
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
    : []),
];

const nextConfig = {
  // The e2e server builds into its own folder, so it can run beside your `npm run dev`
  // (Next allows one dev server per build folder). See playwright.config.mjs.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // The dev-tools badge sits over bottom-left buttons at phone width and intercepts taps in e2e
  // (onboarding "Next" on iPhone 13). Dev-only; error overlays still show.
  devIndicators: false,
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      { source: "/api/:path*", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }] },
    ];
  },
};

export default nextConfig;
