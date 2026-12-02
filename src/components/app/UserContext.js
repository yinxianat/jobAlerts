"use client";
/**
 * The signed-in account for the client app. AuthGuard fills it from
 * GET /api/auth/me → {user, aiUsage?}.
 */
import { createContext, useContext } from "react";

export const UserContext = createContext({ user: null, aiUsage: null, setUser: () => {}, refreshUser: () => {} });

/** @returns {{user:any, aiUsage:any, setUser:(u:any) => void, refreshUser:() => void}} */
export function useUser() {
  return useContext(UserContext);
}

/**
 * The name shown in the header: always the username, so the active account
 * is unmistakable (UX §3; the owner uses several accounts).
 * @param {any} user
 */
export function accountName(user) {
  return user?.username || user?.email || "";
}
