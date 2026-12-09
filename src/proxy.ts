import { NextResponse, type NextRequest } from "next/server";
import { LOGIN_ROUTE, SESSION_COOKIE } from "@/lib/firebase-config";
import { isGuestBlockedApi, isGuestBlockedPage } from "@/lib/guest";
import { isSharePath } from "@/lib/share-link";
import { verifyIdToken } from "@/lib/id-token";

/**
 * Everyone must be signed in (Firebase Auth) to use the site: pages and API routes (asset
 * files come straight from Firebase Storage). The session cookie holds the user's
 * Firebase ID token, kept fresh in the browser by <AuthSync />.
 *
 * Signed out: pages redirect to /login?next=…, everything else gets a 401.
 * Guests (see src/lib/guest.ts): only reads — other API methods get a 403, and pages for
 * editors (trash, local files) redirect to the gallery.
 * View-only share links (/view/<id>, src/lib/share-link.ts) are open to everyone.
 */
export async function proxy(request: NextRequest) {
  if (isSharePath(request.nextUrl.pathname)) return NextResponse.next();
  const user = await verifyIdToken(request.cookies.get(SESSION_COOKIE)?.value);
  const { pathname, search } = request.nextUrl;

  if (user?.guest) {
    if (pathname.startsWith("/api/") && isGuestBlockedApi(pathname, request.method)) {
      return NextResponse.json({ error: "Guests can only view models" }, { status: 403 });
    }
    if (isGuestBlockedPage(pathname)) return NextResponse.redirect(new URL("/", request.url));
  }
  if (user) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  // A page (no file extension): send to the login form, then back here.
  if (request.method === "GET" && !/\.[a-z0-9]+$/i.test(pathname)) {
    const login = new URL(LOGIN_ROUTE, request.url);
    if (pathname !== "/" || search) login.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }
  return new NextResponse("Not signed in", { status: 401 });
}

export const config = {
  // Not: Next.js internals (scripts, styles, fonts, image optimizer, HMR), the favicon,
  // dev-overlay endpoints, the login page itself, and the viewer's public lighting files
  // (public/hdri — share links load them signed out).
  matcher: ["/((?!_next/|__nextjs|favicon\\.ico$|login(?:/|$)|hdri/).*)"],
};
