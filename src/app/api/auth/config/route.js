import { withErrorHandling } from "#lib/http.js";
import { isRegistrationOpen } from "#lib/auth/accounts.js";

export const dynamic = "force-dynamic";

/** GET -> {registrationOpen} (public, Brief v1 change 42). */
export const GET = withErrorHandling(async () => {
  return Response.json({ registrationOpen: await isRegistrationOpen() }, { headers: { "Cache-Control": "no-store" } });
}, { source: "auth" });
