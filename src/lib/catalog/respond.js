/**
 * Glue between Features services and Platform's route helpers: a signed-in route wrapper that
 * turns a FeatureError or a queue WorkError into the standard error shape
 * `{error, message, retryAfter?, field?}`. Anything else is rethrown to `withErrorHandling` (500).
 */
import { jsonError, rateLimited, withErrorHandling } from "../http.js";
import { requireUser } from "../auth/guards.js";
import { FeatureError } from "./error-codes.js";

/**
 * @param {unknown} err
 * @returns {Response|null} the error response, or null when `err` is not an expected failure
 */
export function expectedErrorResponse(err) {
  if (err instanceof FeatureError) {
    if (err.status === 429) return jsonError(429, err.code, err.message, { ...err.extra }, err.extra?.retryAfter ? { "Retry-After": String(err.extra.retryAfter) } : undefined);
    return jsonError(err.status, err.code, err.message, err.extra);
  }
  if (err?.name === "WorkError" && err.code === "too_many_active_work") return jsonError(429, err.code, err.message, { retryAfter: 30 }, { "Retry-After": "30" });
  return null;
}

/**
 * Wrap a route handler that needs a full session. The handler gets `(request, {user, params})`.
 * @param {(request:Request, ctx:{user:object, session:object, params:object}) => Promise<Response>} handler
 * @param {{source?:string}} [options]
 * @returns {(request:Request, ctx?:{params?:Promise<object>|object}) => Promise<Response>}
 */
export function userRoute(handler, { source = "api" } = {}) {
  return withErrorHandling(async (request, ctx) => {
    const auth = await requireUser(request);
    if (auth.response) return auth.response;
    const params = (await ctx?.params) ?? {};
    try {
      return await handler(request, { user: auth.user, session: auth.session, params });
    } catch (err) {
      const res = expectedErrorResponse(err);
      if (res) return res;
      throw err;
    }
  }, { source });
}

export { rateLimited };
