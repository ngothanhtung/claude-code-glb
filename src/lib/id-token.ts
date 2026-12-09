/**
 * Verify a Firebase Auth ID token (RS256 JWT) without the Admin SDK: the signature is checked
 * with Google's published keys (WebCrypto), then the claims Firebase documents —
 * aud = project id, iss = securetoken.google.com/<project>, not expired, has a subject.
 * Works in the proxy and in route handlers / server components.
 */

import { firebaseProjectId, isGuestUser } from "./firebase-config";

const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const CLOCK_SKEW_S = 60;

/** `guest`: signed in with "Continue as guest" (the shared guest account) — may only look. */
export type IdTokenUser = { uid: string; email: string | null; guest: boolean };

type Jwk = JsonWebKey & { kid: string };
let keyCache: { keys: Map<string, CryptoKey>; expires: number } | null = null;

async function fetchKeys(): Promise<Map<string, CryptoKey>> {
  const res = await fetch(JWKS_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`Could not fetch Firebase signing keys (HTTP ${res.status})`);
  const { keys } = (await res.json()) as { keys: Jwk[] };
  const map = new Map<string, CryptoKey>();
  for (const jwk of keys) {
    map.set(
      jwk.kid,
      await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]),
    );
  }
  const maxAge = Number(res.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1] ?? 3600);
  keyCache = { keys: map, expires: Date.now() + maxAge * 1000 };
  return map;
}

async function keyFor(kid: string): Promise<CryptoKey | undefined> {
  if (keyCache && keyCache.expires > Date.now()) {
    const key = keyCache.keys.get(kid);
    if (key) return key;
  }
  // Unknown kid or stale cache: Google rotates keys, so refetch once.
  return (await fetchKeys()).get(kid);
}

const base64UrlBytes = (part: string) => Uint8Array.from(Buffer.from(part, "base64url"));
const base64UrlJson = (part: string): Record<string, unknown> => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

/** The user behind a valid ID token, or null for anything missing, malformed, expired or forged. */
export async function verifyIdToken(token: string | undefined | null): Promise<IdTokenUser | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = base64UrlJson(parts[0]);
    const payload = base64UrlJson(parts[1]);
    if (header.alg !== "RS256" || typeof header.kid !== "string") return null;

    const projectId = firebaseProjectId();
    const now = Math.floor(Date.now() / 1000);
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (typeof payload.sub !== "string" || !payload.sub) return null;
    if (typeof payload.exp !== "number" || payload.exp <= now - CLOCK_SKEW_S) return null;
    if (typeof payload.iat !== "number" || payload.iat > now + CLOCK_SKEW_S) return null;

    const key = await keyFor(header.kid);
    if (!key) return null;
    const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64UrlBytes(parts[2]), signed);
    if (!ok) return null;

    const provider = (payload.firebase as { sign_in_provider?: unknown } | undefined)?.sign_in_provider;
    return {
      uid: payload.sub,
      email: typeof payload.email === "string" ? payload.email : null,
      guest: isGuestUser(payload.sub, provider),
    };
  } catch {
    return null;
  }
}
