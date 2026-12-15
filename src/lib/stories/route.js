/**
 * Route wrapper for /api/stories/** (SB-4, SB-5). Same pipeline as every route (TECHNICAL §4.1):
 * `withErrorHandling` (CSRF check on writes) → `requireUser` → the write rate limit → handler,
 * with FeatureErrors mapped to the standard error shape.
 *
 * Privacy (SB-5): an unexpected error is logged here with its name and code only, never its
 * message or stack. A Prisma error message can echo the query arguments, which here are the
 * user's story text, and the generic handler would otherwise store that message in LogEntry,
 * where admins can read it.
 */
import { jsonError, rateLimited, withErrorHandling } from "../http.js";
import { requireUser } from "../auth/guards.js";
import { limitedOrBurst } from "../auth/limit-policy.js";
import { logger } from "../logger.js";
import { expectedErrorResponse } from "../catalog/respond.js";
import { STORY_WRITE_LIMIT } from "./validate.js";

/** Headers on every story response: private notes are never cached by a proxy or the browser. */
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
 * Wrap a story route handler. The handler gets `(request, {user, params})`.
 * @param {(request:Request, ctx:{user:object, params:object}) => Promise<Response>} handler
 * @param {{write?:boolean, limit?:{maxRequests:number, windowMs:number}, limitName?:string}} [options] `write` counts
 *   the request against STORY_WRITE_LIMIT (60 per 10 minutes per user; admins use the 60/minute burst rail
 *   instead, src/lib/auth/limit-policy.js). `limit` + `limitName` use a separate bucket instead (English practice:
 *   review ratings and Check saves are many small no-AI writes and must not eat the story-edit allowance).
 * @returns {(request:Request, ctx?:{params?:Promise<object>|object}) => Promise<Response>}
 */
export function storyRoute(handler, { write = false, limit: writeLimit = STORY_WRITE_LIMIT, limitName = "write" } = {}) {
  return withErrorHandling(
    async (request, ctx) => {
      const auth = await requireUser(request);
      if (auth.response) return auth.response;
      if (write) {
        // ADMIN LIMIT POLICY: admins spend the shared burst allowance instead of the 60/10 min limit.
        const limit = limitedOrBurst(auth.user, `stories:${limitName}:${auth.user.id}`, writeLimit);
        if (!limit.allowed) return rateLimited(limit.retryAfter);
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
        // Constant message; no err.message, no stack (they can contain story text).
        logger.error("stories", "Story route failed", { name: err?.name, code: err?.code, method: request.method, path });
        return jsonError(500, "server_error", "Something went wrong on our side. Please try again.");
      }
    },
    { source: "stories" }
  );
}
