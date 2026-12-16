"use client";
/** Route-level crash screen. Reports once per error. */
import { useEffect } from "react";
import { reportClientError } from "#lib/client/report-error.js";
import { FullPageError } from "@/components/ui/Misc.js";

export default function RouteError({ error, reset }) {
  useEffect(() => {
    reportClientError(error, { kind: "render", digest: error?.digest, source: "route" });
  }, [error]);
  return (
    <main id="main">
      <FullPageError
        title="Something went wrong."
        body="Reload this page. Your jobs and companies are safe."
        primary={{ label: "Reload", onClick: () => reset?.() }}
        secondary={{ label: "Go to Skill Mall", href: "/mall" }}
      />
    </main>
  );
}
