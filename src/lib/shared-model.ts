import "server-only";
import { assetId } from "./asset-paths";
import { signInWithPassword } from "./firebase-auth-rest";
import { guestAccount } from "./firebase-config";
import { getGlbAsset } from "./glb-assets";
import { backgroundsStore } from "./manifest-store";
import { readModelLook, type ModelLook } from "./model-settings";

/**
 * Data for a view-only share link (src/lib/share-link.ts). Visitors needn't be signed in, so
 * the server reads as the shared guest account — which "Continue as guest" already makes
 * public, and which may only read. Its ID token is kept for most of its hour.
 */
let guest: { token: string; expires: number } | null = null;

async function guestToken(): Promise<string | null> {
  if (!guestAccount) return null;
  if (guest && guest.expires > Date.now()) return guest.token;
  const session = await signInWithPassword(guestAccount.email, guestAccount.password);
  guest = { token: session.idToken, expires: Date.now() + 50 * 60 * 1000 };
  return guest.token;
}

export type SharedModel = {
  id: string;
  name: string;
  url: string;
  thumbnailUrl: string | null;
  look: ModelLook | null;
  /** The background it opens with (download link + label), or none. */
  background: { name: string; url: string } | null;
};

/** The model behind a share link, or null if there is no such model (or sharing isn't set up). */
export async function getSharedModel(id: string): Promise<SharedModel | null> {
  if (!/^[A-Za-z0-9._-]+$/.test(id) || id.startsWith(".")) return null;
  const token = await guestToken();
  if (!token) return null;
  const asset = await getGlbAsset(id, token).catch(() => null);
  if (!asset) return null;

  const model = assetId(asset.name);
  const [look, own, shared] = await Promise.all([
    readModelLook(model, token).catch(() => null),
    backgroundsStore(token, { model }).read().catch(() => []),
    backgroundsStore(token).read().catch(() => []),
  ]);
  // Same rule as the viewer: the saved choice, else the model's first own background, else none.
  const choice = look?.background;
  const entry =
    choice?.kind === "own"
      ? own.find((e) => e.file === choice.file)
      : choice?.kind === "shared"
        ? shared.find((e) => e.file === choice.file)
        : choice?.kind === "none"
          ? undefined
          : own[0];

  return {
    id: model,
    name: asset.name,
    url: asset.url,
    thumbnailUrl: asset.thumbnailUrl ?? null,
    look,
    background: entry ? { name: entry.name, url: entry.url } : null,
  };
}
