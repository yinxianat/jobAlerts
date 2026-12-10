import "./globals.css";
import { headers } from "next/headers";
import { ToastProvider } from "@/components/ui/Toast.js";

export const metadata = {
  title: { default: "CareerPlans", template: "%s · CareerPlans" },
  description: "CareerPlans watches the companies you choose and shows fresh matching job openings every morning.",
  applicationName: "CareerPlans",
  robots: { index: false, follow: false },
  formatDetection: { telephone: false },
  // iOS "Add to Home Screen": the app's name under the icon, and it opens full-screen. The icon is src/app/apple-icon.png.
  appleWebApp: { capable: true, title: "CareerPlans", statusBarStyle: "default" },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAF9F6" },
    { media: "(prefers-color-scheme: dark)", color: "#121316" },
  ],
};

/**
 * Root layout. Owner: Frontend. Live regions for announcements (UX §17).
 * V1-27: src/proxy.js sets a per-request CSP nonce. Reading `x-nonce` here makes every page
 * dynamically rendered, so each response carries its own nonce; Next adds it to its own
 * scripts from the request's CSP header. We render no inline scripts of our own; anything
 * added later must take `nonce={nonce}`.
 */
export default async function RootLayout({ children }) {
  const nonce = (await headers()).get("x-nonce") || undefined;
  return (
    <html lang="en" data-csp={nonce ? "nonce" : undefined}>
      <body>
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <ToastProvider>{children}</ToastProvider>
        <div id="live-status" className="sr-only" aria-live="polite" role="status" />
        <div id="live-alert" className="sr-only" aria-live="assertive" role="alert" />
      </body>
    </html>
  );
}
