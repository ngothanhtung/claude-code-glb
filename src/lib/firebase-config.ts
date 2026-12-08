/**
 * Firebase web config, from .env.local (see .env.example). Shared by the browser (Auth SDK),
 * the server (ID token checks, Firestore / Storage REST) and the CLI (node --env-file). These values are public by design;
 * access is enforced by Firebase Auth and the Firestore security rules (firestore.rules).
 */
export const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
};

/** The Cloud Storage for Firebase bucket holding every asset file (see firebase-storage.ts). */
export function storageBucket(): string {
  const bucket = firebaseConfig.storageBucket;
  if (!bucket) throw new Error("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET is not set (copy .env.example to .env.local)");
  return bucket;
}

export function firebaseProjectId(): string {
  const id = firebaseConfig.projectId;
  if (!id) throw new Error("NEXT_PUBLIC_FIREBASE_PROJECT_ID is not set (copy .env.example to .env.local)");
  return id;
}

/** Cookie holding the signed-in user's Firebase ID token (kept fresh by <AuthSync />). */
export const SESSION_COOKIE = "__session";

export const LOGIN_ROUTE = "/login";
