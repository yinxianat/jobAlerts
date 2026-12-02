import { userRoute } from "#lib/catalog/respond.js";
import { acceptDrop } from "#lib/sources/watch.js";

/**
 * POST /api/sources/:id/accept-drop. Regular user → {mode:"hidden_for_me", hidden}; admin →
 * 202 {mode:"recheck", checkRunId} (a fresh check that skips only the drop rule, audited).
 */
export const POST = userRoute(async (request, { user, params }) => {
  const r = await acceptDrop(user, params.id);
  return Response.json(r, { status: r.mode === "recheck" ? 202 : 200 });
});
