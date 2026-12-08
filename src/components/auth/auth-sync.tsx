"use client";

import { useEffect } from "react";
import { onIdTokenChanged } from "firebase/auth";
import { firebaseAuth, writeSessionCookie } from "@/lib/firebase-client";
import { LOGIN_ROUTE } from "@/lib/firebase-config";

/**
 * Keeps the session cookie in step with Firebase Auth, on every page: a refreshed ID token
 * is written as soon as Firebase issues it, and signing out (here or in another tab) clears
 * the cookie and goes to the login page.
 */
export function AuthSync() {
  useEffect(() => {
    const auth = firebaseAuth();
    const stop = onIdTokenChanged(auth, async (user) => {
      if (user) {
        writeSessionCookie(await user.getIdToken());
      } else {
        writeSessionCookie(null);
        if (location.pathname !== LOGIN_ROUTE) {
          const next = `${location.pathname}${location.search}`;
          location.replace(`${LOGIN_ROUTE}${next === "/" ? "" : `?next=${encodeURIComponent(next)}`}`);
        }
      }
    });
    // Timers sleep with the laptop: on return, refresh a token that has expired meanwhile.
    const wake = () => {
      if (document.visibilityState === "visible") void auth.currentUser?.getIdToken();
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);
  return null;
}
