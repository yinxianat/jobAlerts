import { feedRoute, privateJson } from "#lib/feed/route.js";
import { startMore } from "#lib/feed/service.js";

/**
 * POST /api/feed/more ("Give me more") → 202 {workItemId}, 200 {workItemId:null} for a library batch, or
 * 429 feed_extra_used after the one extra batch (regular users; admins may ask again, DQ-5 + ADMIN LIMIT POLICY).
 */
export const POST = feedRoute(
  async (request, { user }) => {
    const r = await startMore(user);
    return privateJson({ workItemId: r.workItemId ?? null, libraryReason: r.libraryReason ?? null }, r.status);
  },
  { limit: "generate" }
);
