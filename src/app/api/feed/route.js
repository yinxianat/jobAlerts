import { badRequest } from "#lib/http.js";
import { feedRoute, privateJson } from "#lib/feed/route.js";
import { getFeed, parseFeedDate } from "#lib/feed/service.js";

export const dynamic = "force-dynamic";

/**
 * GET /api/feed?date= (default today) → {day:{localDate, status, extraUsed, workItemId?}, questions, canGenerateMore,
 * preferencesSaved, aiAvailable}. Never writes (DQ-2): the client starts today's batch with POST /api/feed/generate.
 */
export const GET = feedRoute(async (request, { user }) => {
  const d = parseFeedDate(new URL(request.url).searchParams.get("date"));
  if (!d.ok) return badRequest(d.message, "date");
  return privateJson(await getFeed(user, d.date));
});
