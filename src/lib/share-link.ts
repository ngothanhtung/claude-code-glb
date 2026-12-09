/**
 * View-only share links: `/view/<model id>` shows a library model with its saved look to
 * anyone, signed in or not (no library, no download, no editing). An optional `?v=` carries a
 * camera angle. Shared by the proxy, the server page and the viewer (no Node imports).
 */

export const SHARE_PREFIX = "/view/";

export const isSharePath = (pathname: string) => pathname.startsWith(SHARE_PREFIX);

/** The path of a model's share link, with an encoded camera view if given. */
export function sharePath(modelId: string, view?: unknown): string {
  const path = `${SHARE_PREFIX}${encodeURIComponent(modelId)}`;
  return view ? `${path}?v=${encodeView(view)}` : path;
}

/** JSON → base64url (short numbers keep the link short). */
export function encodeView(view: unknown): string {
  const json = JSON.stringify(view, (_key, value: unknown) =>
    typeof value === "number" ? Math.round(value * 1e4) / 1e4 : value,
  );
  return btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeView(encoded: string | null | undefined): unknown {
  if (!encoded || encoded.length > 2000) return null;
  try {
    return JSON.parse(atob(encoded.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}
