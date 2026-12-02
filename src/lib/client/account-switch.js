/**
 * Account-switch detection (R2-14, PO-9). The owner uses several accounts in
 * one browser. A tab left open must never show one account's data under
 * another account's name, so the signed-in pages re-read /api/auth/me:
 *   - when the window gains focus or becomes visible (at most once per 30 s),
 *   - at once when another tab posts on BroadcastChannel("cp-auth"), which
 *     the client does after every sign-in, account setup and sign-out.
 * If the user id changed, the page reloads (and says who is signed in now);
 * if the session is gone, it goes to sign in.
 */

export const AUTH_CHANNEL = "cp-auth";
export const RECHECK_MIN_MS = 30_000;
const SWITCHED_KEY = "cp.switchedTo";

/**
 * Tell other tabs that the account in this browser changed. Never throws.
 * @param {"login"|"logout"} kind
 * @param {{userId?:string|null}} [info]
 * @param {typeof globalThis.BroadcastChannel} [Channel] test seam
 */
export function announceAuthChange(kind, info = {}, Channel = globalThis.BroadcastChannel) {
  if (typeof Channel !== "function") return;
  try {
    const ch = new Channel(AUTH_CHANNEL);
    ch.postMessage({ kind, userId: info.userId ?? null, at: Date.now() });
    ch.close();
  } catch {
    // unsupported or blocked: focus/visibility checks still catch the switch
  }
}

/**
 * What to do after re-reading /api/auth/me.
 * @param {string|null|undefined} knownUserId the account this page shows
 * @param {{user?:{id?:string}}|null} me the response, or null when it failed
 * @param {{code?:string, status?:number}|null} [error]
 * @returns {"same"|"switched"|"signed_out"|"unknown"} "unknown" = couldn't tell (offline, 5xx): change nothing
 */
export function decideAccountCheck(knownUserId, me, error = null) {
  if (error) return error.code === "unauthenticated" || error.status === 401 ? "signed_out" : "unknown";
  const id = me?.user?.id;
  if (!id) return "unknown";
  if (!knownUserId) return "unknown";
  return id === knownUserId ? "same" : "switched";
}

/**
 * Whether a focus/visibility recheck is due (broadcasts skip the throttle).
 * @param {number} lastAt
 * @param {number} now
 */
export function recheckDue(lastAt, now) {
  return !lastAt || now - lastAt >= RECHECK_MIN_MS;
}

/**
 * Remember, across the reload, which account the page switched to.
 * @param {string} username
 * @param {Storage} [storage]
 */
export function rememberSwitch(username, storage = globalThis.sessionStorage) {
  try {
    storage?.setItem(SWITCHED_KEY, String(username || ""));
  } catch {
    // storage blocked: the reload still shows the right account
  }
}

/**
 * Read and clear the remembered switch.
 * @param {Storage} [storage]
 * @returns {string|null} the username, or null
 */
export function takeSwitch(storage = globalThis.sessionStorage) {
  try {
    const v = storage?.getItem(SWITCHED_KEY);
    if (v == null) return null;
    storage.removeItem(SWITCHED_KEY);
    return v;
  } catch {
    return null;
  }
}
