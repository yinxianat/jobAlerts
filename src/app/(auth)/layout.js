/** Auth pages: a centred card, no app chrome, no session needed. */
export default function AuthLayout({ children }) {
  return (
    <main id="main" className="flex min-h-dvh flex-col items-center px-4 py-10 sm:justify-center">
      <p className="mb-6 text-[20px] font-semibold tracking-tight">CareerPlans</p>
      <div className="w-full max-w-[420px] rounded-lg border border-border bg-surface p-5 shadow-1 sm:p-6">{children}</div>
    </main>
  );
}
