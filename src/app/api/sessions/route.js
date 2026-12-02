import { withErrorHandling } from "#lib/http.js";
import { requireUser } from "#lib/auth/guards.js";
import { listSessions } from "#lib/auth/sessions.js";

export const dynamic = "force-dynamic";

/** GET -> {sessions:[{id, userAgentLabel, ipHint, createdAt, lastSeenAt, expiresAt, current}]} (this user's active devices). */
export const GET = withErrorHandling(async (request) => {
  const auth = await requireUser(request);
  if (auth.response) return auth.response;
  return Response.json({ sessions: await listSessions(auth.user.id, { currentSessionId: auth.session.id }) }, { headers: { "Cache-Control": "no-store" } });
}, { source: "auth" });
