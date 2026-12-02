"use client";
/**
 * Sign out of this device: POST /api/auth/logout, then a full navigation to
 * /login so no signed-in state survives in memory. Navigates even when the
 * request fails (an expired session is already signed out).
 */
import { api } from "#lib/client/api.js";
import { announceAuthChange } from "#lib/client/account-switch.js";

export async function signOut() {
  try {
    await api("/api/auth/logout", { method: "POST", body: {}, redirectOn401: false, timeoutMs: 8000 });
  } catch {
    // the cookie may already be gone; the login page is still the right place
  }
  announceAuthChange("logout");
  window.location.replace("/login");
}
