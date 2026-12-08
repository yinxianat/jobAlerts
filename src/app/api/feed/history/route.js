import { feedRoute, privateJson } from "#lib/feed/route.js";
import { listHistory } from "#lib/feed/service.js";

export const dynamic = "force-dynamic";

/** GET /api/feed/history?cursor= → {questions, nextCursor}: questions from days before today, newest first. */
export const GET = feedRoute(async (request, { user }) => {
  const cursor = Number.parseInt(new URL(request.url).searchParams.get("cursor") ?? "", 10);
  return privateJson(await listHistory(user.id, Number.isInteger(cursor) && cursor > 0 && cursor < 100_000 ? cursor : 0));
});
