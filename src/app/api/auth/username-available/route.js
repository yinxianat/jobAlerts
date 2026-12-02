import { withErrorHandling } from "#lib/http.js";
import { requireSetupGrant } from "#lib/auth/guards.js";
import { overLimit } from "#lib/auth/route-helpers.js";
import { validateUsername, isUsernameAvailable, suggestUsernames } from "#lib/auth/usernames.js";

export const dynamic = "force-dynamic";

/** GET ?u= -> {available, suggestions:[2], message?}. Setup grant only; 30 per minute per grant. */
export const GET = withErrorHandling(async (request) => {
  const grant = await requireSetupGrant(request);
  if (grant.response) return grant.response;
  const limited = overLimit(`username-available:${grant.session.id}`, 30, 60_000);
  if (limited) return limited;
  const raw = new URL(request.url).searchParams.get("u") ?? "";
  const check = validateUsername(raw);
  if (!check.ok) return Response.json({ available: false, suggestions: await suggestUsernames(raw || grant.user.email.split("@")[0]), message: check.message });
  const available = await isUsernameAvailable(check.username);
  return Response.json({ available, suggestions: available ? [] : await suggestUsernames(check.username) }, { headers: { "Cache-Control": "no-store" } });
}, { source: "auth" });
