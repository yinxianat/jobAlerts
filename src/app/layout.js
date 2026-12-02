import "./globals.css";
import { ToastProvider } from "@/components/ui/Toast.js";

export const metadata = {
  title: { default: "CareerPlans", template: "%s · CareerPlans" },
  description: "CareerPlans watches the companies you choose and shows fresh matching job openings every morning.",
  applicationName: "CareerPlans",
  robots: { index: false, follow: false },
  formatDetection: { telephone: false },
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

/** Root layout. Owner: Frontend. Live regions for announcements (UX §17). */
export default function RootLayout({ children }) {
  return (
    <html lang="en">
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
