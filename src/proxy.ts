import { NextResponse, type NextRequest } from "next/server";
import { LOGIN_ROUTE, SESSION_COOKIE } from "@/lib/firebase-config";
import { verifyIdToken } from "@/lib/id-token";

/**
 * Everyone must be signed in (Firebase Auth) to use the site: pages and API routes (asset
 * files come straight from Firebase Storage). The session cookie holds the user's
 * Firebase ID token, kept fresh in the browser by <AuthSync />.
 *
 * Signed out: pages redirect to /login?next=…, everything else gets a 401.
 */
export async function proxy(request: NextRequest) {
  const user = await verifyIdToken(request.cookies.get(SESSION_COOKIE)?.value);
  if (user) return NextResponse.next();

  const { pathname, search } = request.nextUrl;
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
  // dev-overlay endpoints, and the login page itself.
  matcher: ["/((?!_next/|__nextjs|favicon\\.ico$|login(?:/|$)).*)"],
};
