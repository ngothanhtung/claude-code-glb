/**
 * Deleting a model from the library is reversible: everything that belongs to it — the .glb,
 * its thumbnail and its own animations — moves into `.trash/<id>/` (outside public/, ignored
 * by git) together with its data.json entry and position, so it can be put back exactly.
 * Empty the folder by hand to free the space for good.
 */

import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { readManifest, writeManifest, type ManifestEntry } from "./asset-manifest";
import { assetId, THUMBNAIL_DIR, thumbnailFileName } from "./asset-paths";
import { sanitizeFileName } from "./glb-assets";

export const TRASH_DIR = path.join(process.cwd(), ".trash");

type TrashMeta = {
  name: string;
  deletedAt: string;
  /** The data.json entry and its index, to restore the gallery order. */
  entry: ManifestEntry | null;
  index: number;
  thumbnail: boolean;
  animations: boolean;
};

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

function paths(assetsDir: string, animationsDir: string, name: string) {
  return {
    model: path.join(assetsDir, name),
    thumbnail: path.join(assetsDir, THUMBNAIL_DIR, thumbnailFileName(name)),
    animations: path.join(animationsDir, assetId(name)),
  };
}

/** Move a model (and what belongs to it) to the trash. Returns the id to restore it with. */
export async function trashAsset(assetsDir: string, animationsDir: string, name: string): Promise<{ trashId: string }> {
  if (sanitizeFileName(name) !== name) throw new Error("Invalid asset name");
  const from = paths(assetsDir, animationsDir, name);
  if (!(await exists(from.model))) throw new Error(`No model ${name} in public/assets`);

  const trashId = `${Date.now()}-${assetId(name)}`;
  const dir = path.join(TRASH_DIR, trashId);
  await mkdir(dir, { recursive: true });

  const manifest = await readManifest(assetsDir).catch(() => null);
  const index = manifest ? manifest.items.findIndex((e) => e.name === name) : -1;

  const meta: TrashMeta = {
    name,
    deletedAt: new Date().toISOString(),
    entry: index >= 0 ? manifest!.items[index] : null,
    index,
    thumbnail: await exists(from.thumbnail),
    animations: await exists(from.animations),
  };
  await writeFile(path.join(dir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);

  // The model goes first: once it's gone the gallery no longer lists it.
  await rename(from.model, path.join(dir, name));
  if (meta.thumbnail) await rename(from.thumbnail, path.join(dir, "thumbnail.webp"));
  if (meta.animations) await rename(from.animations, path.join(dir, "animations"));

  if (manifest && index >= 0) {
    await writeManifest(assetsDir, { version: 1, items: manifest.items.filter((e) => e.name !== name) });
  }
  return { trashId };
}

/** Put a trashed model back where it was. Fails if a model with that name exists again. */
export async function restoreAsset(assetsDir: string, animationsDir: string, trashId: string): Promise<{ name: string }> {
  if (!/^\d+-[A-Za-z0-9._-]+$/.test(trashId)) throw new Error("Invalid trash id");
  const dir = path.join(TRASH_DIR, trashId);
  const meta = JSON.parse(await readFile(path.join(dir, "meta.json"), "utf8").catch(() => "null")) as TrashMeta | null;
  if (!meta) throw new Error("Nothing to restore (already restored or emptied)");

  const to = paths(assetsDir, animationsDir, meta.name);
  if (await exists(to.model)) throw new Error(`A model named ${meta.name} exists again — rename or delete it first`);

  if (meta.animations) {
    await mkdir(animationsDir, { recursive: true });
    if (!(await exists(to.animations))) await rename(path.join(dir, "animations"), to.animations);
  }
  if (meta.thumbnail) {
    await mkdir(path.dirname(to.thumbnail), { recursive: true });
    await rename(path.join(dir, "thumbnail.webp"), to.thumbnail);
  }
  // Model last: the gallery lists it only once its thumbnail is back (no needless re-render).
  await rename(path.join(dir, meta.name), to.model);

  const manifest = await readManifest(assetsDir).catch(() => null);
  if (manifest && meta.entry && !manifest.items.some((e) => e.name === meta.name)) {
    const items = [...manifest.items];
    items.splice(Math.min(Math.max(meta.index, 0), items.length), 0, meta.entry);
    await writeManifest(assetsDir, { version: 1, items });
  }
  await rm(dir, { recursive: true, force: true });
  return { name: meta.name };
}
