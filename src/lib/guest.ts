import { isGuestUser } from "./firebase-config";

/**
 * Guests ("Continue as guest" on the login page: the shared guest account) may look at the
 * gallery and open models — nothing else: no upload, import, download, edit, delete or trash.
 * Enforced by the proxy (pages, API methods), the route handlers (requireEditor) and the
 * Firebase rules; the UI only hides what a guest can't use.
 */

/** Pages a guest is sent away from (to the gallery). */
export const GUEST_BLOCKED_PAGES = ["/trash", "/local", "/download", "/backgrounds"];

/** API paths a guest may not even read. Every other API path: GET only. */
export const GUEST_BLOCKED_API = ["/api/trash", "/api/logs"];

const matches = (pathname: string, prefixes: string[]) =>
  prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));

export const isGuestBlockedPage = (pathname: string) => matches(pathname, GUEST_BLOCKED_PAGES);

export const isGuestBlockedApi = (pathname: string, method: string) =>
  matches(pathname, GUEST_BLOCKED_API) || (method !== "GET" && method !== "HEAD");

/**
 * Whether an ID token belongs to a guest, from its claims alone (no signature check): for the
 * UI, which only decides what to show. The server verifies the token (see id-token.ts).
 */
export function tokenIsGuest(token: string): boolean {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(part)) as { sub?: string; firebase?: { sign_in_provider?: string } };
    return isGuestUser(payload.sub ?? "", payload.firebase?.sign_in_provider);
  } catch {
    return false;
  }
}
