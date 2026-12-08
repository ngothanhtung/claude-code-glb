import "server-only";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "./firebase-config";
import { verifyIdToken, type IdTokenUser } from "./id-token";

/** The signed-in user and their ID token (used to call Firestore as that user). */
export type Session = IdTokenUser & { token: string };

/** Read and verify the session cookie. Null when signed out or the token is no longer valid. */
export async function getSession(): Promise<Session | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  await io(); // checking expiry reads the clock: always at request time, never in a prerender
  const user = await verifyIdToken(token);
  return user && token ? { ...user, token } : null;
}

/**
 * For route handlers: the session, or a 401 response to return as is.
 * The proxy already turns away signed-out requests; this is the check next to the data.
 */
export async function requireSession(): Promise<Session | NextResponse> {
  const session = await getSession();
  return session ?? NextResponse.json({ error: "Not signed in" }, { status: 401 });
}
