import { feedRoute, privateJson } from "#lib/feed/route.js";
import { startGenerate } from "#lib/feed/service.js";

/**
 * POST /api/feed/generate → 202 {workItemId} while AI writes today's batch; 200 {workItemId:null, libraryReason?}
 * when today already exists or the library filled it at once (DQ-2, DQ-5).
 */
export const POST = feedRoute(
  async (request, { user }) => {
    const r = await startGenerate(user);
    return privateJson({ workItemId: r.workItemId ?? null, libraryReason: r.libraryReason ?? null }, r.status);
  },
  { limit: "generate" }
);
