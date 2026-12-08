/**
 * Email/password sign-in over the Firebase Auth REST API, for scripts (the CLI) that need an
 * ID token to act as a user on Storage and Firestore. Erasable TypeScript, no dependencies.
 */

import { firebaseConfig } from "./firebase-config.ts";

export type ScriptSession = { idToken: string; email: string };

export async function signInWithPassword(email: string, password: string): Promise<ScriptSession> {
  if (!firebaseConfig.apiKey) throw new Error("NEXT_PUBLIC_FIREBASE_API_KEY is not set (copy .env.example to .env.local)");
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseConfig.apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const body = (await res.json()) as { idToken?: string; email?: string; error?: { message?: string } };
  if (!res.ok || !body.idToken) throw new Error(`Sign-in failed: ${body.error?.message ?? `HTTP ${res.status}`}`);
  return { idToken: body.idToken, email: body.email ?? email };
}

/** Sign in with STUDIO3DR_EMAIL / STUDIO3DR_PASSWORD from the environment (.env.local). */
export async function signInFromEnv(): Promise<ScriptSession> {
  const email = process.env.STUDIO3DR_EMAIL;
  const password = process.env.STUDIO3DR_PASSWORD;
  if (!email || !password) {
    throw new Error("Set STUDIO3DR_EMAIL and STUDIO3DR_PASSWORD (a Studio 3DR account) in .env.local");
  }
  return signInWithPassword(email, password);
}
