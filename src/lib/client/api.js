/**
 * The one fetch wrapper every page uses. Adapted from AhaReading
 * src/lib/client/api.js on 2026-11-27 (no service-worker cache, no offline
 * queue). Same-origin JSON only. Parses the API error shape
 * `{error, message, retryAfter?, field?}` into an ApiError, maps a network
 * failure to "offline", and turns a 401 into a redirect to
 * `/login?next=<here>`, except on the auth pages themselves.
 */
import { isAuthPath, loginUrl } from "./next-path.js";

/** Error thrown by `api()`; `code` is the server's `error` field or a client code. */
export class ApiError extends Error {
  /**
   * @param {{code:string, message?:string, status?:number, retryAfter?:number|null, field?:string|null, data?:object|null}} init
   */
  constructor({ code, message, status = 0, retryAfter = null, field = null, data = null }) {
    super(message || code);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
    this.field = field;
    this.data = data;
  }
}

/** Fired on window just before a 401 redirect so open forms can stash drafts. */
export const BEFORE_AUTH_REDIRECT = "cp:before-auth-redirect";

let redirecting = false;

/** @internal test hook */
export function resetRedirectStateForTests() {
  redirecting = false;
}

/**
 * Send the browser to the sign-in page, remembering where it was.
 * No-op on the auth pages (a 401 there is an ordinary form error).
 * @returns {boolean} whether a redirect was started
 */
export function redirectToLogin() {
  if (typeof window === "undefined" || redirecting) return false;
  const path = window.location.pathname;
  if (isAuthPath(path)) return false;
  redirecting = true;
  try {
    window.dispatchEvent(new Event(BEFORE_AUTH_REDIRECT));
  } catch {
    // a draft saver failing must not keep the user on a dead session
  }
  window.location.replace(loginUrl(path + window.location.search, { reason: "expired" }));
  return true;
}

function combineSignals(signals) {
  const live = signals.filter(Boolean);
  if (live.length <= 1) return live[0];
  if (typeof AbortSignal.any === "function") return AbortSignal.any(live);
  const controller = new AbortController();
  for (const s of live) {
    if (s.aborted) controller.abort(s.reason);
    else s.addEventListener("abort", () => controller.abort(s.reason), { once: true });
  }
  return controller.signal;
}

function parseRetryAfter(body, response) {
  const fromBody = Number(body?.retryAfter);
  if (Number.isFinite(fromBody) && fromBody > 0) return Math.ceil(fromBody);
  const header = Number(response.headers?.get?.("retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.ceil(header);
  return null;
}

/**
 * The fallback code for a status the server sent without a JSON error body.
 * @param {number} status
 * @returns {string}
 */
export function codeForStatus(status) {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 413) return "payload_too_large";
  if (status === 423) return "account_locked";
  if (status === 429) return "rate_limited";
  if (status === 503) return "service_unavailable";
  if (status >= 500) return "server_error";
  return "invalid_input";
}

/**
 * @param {string} path same-origin API path, e.g. "/api/today"
 * @param {{method?:string, body?:any, signal?:AbortSignal, timeoutMs?:number, redirectOn401?:boolean, keepalive?:boolean}} [options]
 * @returns {Promise<any>} parsed JSON, or null for an empty body (204)
 * @throws {ApiError} server codes, plus "offline", "timeout", "aborted", "server_error"
 */
export async function api(path, { method = "GET", body, signal, timeoutMs = 20000, redirectOn401 = true, keepalive } = {}) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) {
    throw new ApiError({ code: "invalid_input", message: "API paths must be same-origin." });
  }
  const timeoutController = timeoutMs > 0 ? new AbortController() : null;
  const timer = timeoutController ? setTimeout(() => timeoutController.abort("timeout"), timeoutMs) : null;
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: combineSignals([signal, timeoutController?.signal]),
      credentials: "same-origin",
      cache: "no-store",
      keepalive,
    });
  } catch (err) {
    if (timeoutController?.signal.aborted && !signal?.aborted) {
      throw new ApiError({ code: "timeout", message: "That took too long." });
    }
    if (signal?.aborted || err?.name === "AbortError") {
      throw new ApiError({ code: "aborted", message: "Cancelled." });
    }
    throw new ApiError({ code: "offline", message: "You're offline." });
  } finally {
    if (timer) clearTimeout(timer);
  }

  let data = null;
  const text = await response.text().catch(() => "");
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && redirectOn401) redirectToLogin();
    throw new ApiError({
      code: typeof data?.error === "string" ? data.error : codeForStatus(response.status),
      message: typeof data?.message === "string" ? data.message : "",
      status: response.status,
      retryAfter: parseRetryAfter(data, response),
      field: typeof data?.field === "string" ? data.field : null,
      data,
    });
  }
  return data;
}

/**
 * Normalise anything thrown into an ApiError (render crashes, unexpected throws).
 * @param {unknown} err
 * @returns {ApiError}
 */
export function toApiError(err) {
  if (err instanceof ApiError) return err;
  return new ApiError({ code: "server_error", message: "" });
}

/**
 * True when the route isn't deployed yet (the catch-all answers 404 not_found).
 * Pages use it to show "not available yet" instead of a crash.
 * @param {unknown} err
 */
export function isMissingRoute(err) {
  return err instanceof ApiError && err.status === 404 && (err.code === "not_found" || !err.data);
}
