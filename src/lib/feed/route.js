/**
 * Route wrapper for /api/feed/** (DQ-5). Same pipeline as every route (TECHNICAL §4.1): `withErrorHandling`
 * (requireSameOrigin on every non-GET) → `requireUser` → the route's rate limit → handler, with FeatureErrors
 * and queue WorkErrors mapped to the standard error shape.
 *
 * Rate limits go through `limitedOrBurst` (ADMIN LIMIT POLICY): regular users get the DQ-5 limits; admins
 * spend from the shared 60/minute burst rail instead.
 *
 * Privacy (as the story routes, SB-5): an unexpected error is logged with a fixed message, its name and
 * code only, never its message or stack, since a Prisma error can echo an answer, a comment or the
 * guidance note.
 */
import { jsonError, rateLimited, withErrorHandling } from "../http.js";
import { requireUser } from "../auth/guards.js";
import { limitedOrBurst } from "../auth/limit-policy.js";
import { logger } from "../logger.js";
import { expectedErrorResponse } from "../catalog/respond.js";
import { FEED_RATE_LIMITS } from "../catalog/feed.js";

/** Headers on every feed response: private, never cached. */
export const PRIVATE_HEADERS = Object.freeze({ "Cache-Control": "private, no-store" });

/**
 * @param {unknown} body
 * @param {number} [status]
 * @returns {Response} JSON with the private no-store header
 */
export function privateJson(body, status = 200) {
  return Response.json(body, { status, headers: PRIVATE_HEADERS });
}

/**
 * Wrap a feed route handler. The handler gets `(request, {user, params})`.
 * @param {(request:Request, ctx:{user:object, params:object}) => Promise<Response>} handler
 * @param {{limit?:"generate"|"feedback"|"preferences"|"save"}} [options] the DQ-5 limit this route counts against
 * @returns {(request:Request, ctx?:{params?:Promise<object>|object}) => Promise<Response>}
 */
export function feedRoute(handler, { limit } = {}) {
  return withErrorHandling(
    async (request, ctx) => {
      const auth = await requireUser(request);
      if (auth.response) return auth.response;
      if (limit) {
        const r = limitedOrBurst(auth.user, `feed:${limit}:${auth.user.id}`, FEED_RATE_LIMITS[limit]);
        if (!r.allowed) return rateLimited(r.retryAfter);
      }
      const params = (await ctx?.params) ?? {};
      try {
        return await handler(request, { user: auth.user, params });
      } catch (err) {
        const res = expectedErrorResponse(err);
        if (res) return res;
        let path;
        try {
          path = new URL(request.url).pathname;
        } catch {
          path = undefined;
        }
        // Constant message; no err.message, no stack (they can contain answers or comments).
        logger.error("feed", "Feed route failed", { name: err?.name, code: err?.code, method: request.method, path });
        return jsonError(500, "server_error", "Something went wrong on our side. Please try again.");
      }
    },
    { source: "feed" }
  );
}
