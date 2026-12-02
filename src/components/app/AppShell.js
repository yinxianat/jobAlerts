"use client";
/**
 * Signed-in chrome (UX §3): sidebar or tab bar, a header that always shows
 * the active username, the offline banner, and an error boundary around
 * the page. No Ask button in phase 1a (Brief v1 change 1).
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useStoredState } from "#lib/client/hooks.js";
import ErrorBoundary from "@/components/ErrorBoundary.js";
import { Sidebar, TabBar, SignedInAs } from "./Nav.js";
import OfflineBanner from "./OfflineBanner.js";

export default function AppShell({ children }) {
  const pathname = usePathname();
  const [sidebar] = useStoredState("cp.sidebar", "open");
  const pad = sidebar === "collapsed" ? "lg:pl-[76px]" : "lg:pl-[232px]";
  return (
    <>
      <Sidebar />
      <div className={pad}>
        <OfflineBanner />
        <header className="sticky top-0 z-20 border-b border-border bg-bg/90 backdrop-blur safe-top lg:hidden">
          <div className="mx-auto flex min-h-[52px] max-w-[1120px] items-center justify-between gap-3 px-4">
            <Link href="/today" className="font-semibold text-text no-underline">
              CareerPlans
            </Link>
            <SignedInAs className="text-right" />
          </div>
        </header>
        <div className="hidden justify-end px-6 pt-3 lg:flex">
          <SignedInAs />
        </div>
        <main id="main" className="app-main mx-auto max-w-[1120px] px-4 pt-4 lg:px-8">
          <ErrorBoundary name="app" key={pathname}>
            {children}
          </ErrorBoundary>
        </main>
      </div>
      <TabBar />
    </>
  );
}
