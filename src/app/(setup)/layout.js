import AuthGuard from "@/components/app/AuthGuard.js";
import { SignedInAs } from "@/components/app/Nav.js";

/** Onboarding: signed in, but without the app navigation (it's skippable and short). */
export default function SetupLayout({ children }) {
  return (
    <AuthGuard>
      <header className="border-b border-border bg-surface safe-top">
        <div className="mx-auto flex min-h-[52px] max-w-[720px] items-center justify-between gap-3 px-4">
          <p className="font-semibold">CareerPlans</p>
          <SignedInAs />
        </div>
      </header>
      <main id="main" className="mx-auto max-w-[720px] px-4 py-8">
        {children}
      </main>
    </AuthGuard>
  );
}
