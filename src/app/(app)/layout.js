import AuthGuard from "@/components/app/AuthGuard.js";
import AppShell from "@/components/app/AppShell.js";

export const metadata = { robots: { index: false } };

/** Signed-in pages: session gate + app chrome. */
export default function AppLayout({ children }) {
  return (
    <AuthGuard>
      <AppShell>{children}</AppShell>
    </AuthGuard>
  );
}
