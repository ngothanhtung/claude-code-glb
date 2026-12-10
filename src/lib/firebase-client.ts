"use client";

import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { firebaseConfig, SESSION_COOKIE } from "./firebase-config";

export function firebaseApp() {
  return getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
}

/** The browser's Firebase Auth instance (created on first use; signed-in state persists in IndexedDB). */
export function firebaseAuth(): Auth {
  return getAuth(firebaseApp());
}

/** Fired on window whenever the session cookie is written (see useCanEdit). */
export const SESSION_CHANGE_EVENT = "studio3dr:session";

/**
 * Mirror the ID token into the session cookie the server checks (proxy + route handlers).
 * The token lives an hour; Firebase refreshes it before then and <AuthSync /> writes the new one.
 */
export function writeSessionCookie(token: string | null) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = token
    ? `${SESSION_COOKIE}=${token}; Path=/; Max-Age=3600; SameSite=Lax${secure}`
    : `${SESSION_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  window.dispatchEvent(new Event(SESSION_CHANGE_EVENT));
}
