"use client";

import { useSyncExternalStore } from "react";
import { SESSION_COOKIE } from "@/lib/firebase-config";
import { SESSION_CHANGE_EVENT } from "@/lib/firebase-client";
import { tokenIsGuest } from "@/lib/guest";

function readToken(): string | null {
  const prefix = `${SESSION_COOKIE}=`;
  return document.cookie.split("; ").find((c) => c.startsWith(prefix))?.slice(prefix.length) || null;
}

/** Whether the session cookie belongs to a guest (read now, outside React). */
export function sessionIsGuest(): boolean {
  const token = readToken();
  return token ? tokenIsGuest(token) : false;
}

const subscribe = (listener: () => void) => {
  window.addEventListener(SESSION_CHANGE_EVENT, listener);
  return () => window.removeEventListener(SESSION_CHANGE_EVENT, listener);
};

/**
 * Whether the signed-in user may change the library (upload, import, edit, delete, trash):
 * everyone but guests. False while prerendering — controls for editors appear once the page
 * runs in the browser, so a guest never sees them flash. The server enforces it either way.
 */
export function useCanEdit(): boolean {
  return useSyncExternalStore(subscribe, () => readToken() !== null && !sessionIsGuest(), () => false);
}
