/**
 * Deleting is reversible and instant: only the Firestore records move into the "trash"
 * collection — with the gallery position, for a model — while the files stay where they are
 * in Storage. Restoring moves the record back. (Files of trashed items are cleaned up by
 * hand: the trash documents say which.)
 *
 *   trash/<time>-<model id>               { kind: "model", entry, index, deletedAt }
 *   trash/anim-<time>-<model id>-<name>   { kind: "animation", entry, deletedAt }
 */

import { readManifest, writeManifest, parseManifestEntry, type ManifestStore } from "./asset-manifest.ts";
import { assetId } from "./asset-paths.ts";
import { commit, getDocument } from "./firestore-rest.ts";
import { sanitizeFileName } from "./glb-assets.ts";

export const TRASH = "trash";

/** Move a model out of the library. Returns the id to restore it with. */
export async function trashAsset(store: ManifestStore, name: string, idToken: string): Promise<{ trashId: string }> {
  if (sanitizeFileName(name) !== name) throw new Error("Invalid asset name");
  const manifest = await readManifest(store);
  const index = manifest.items.findIndex((e) => e.name === name);
  if (index < 0) throw new Error(`No model ${name} in the library`);

  const trashId = `${Date.now()}-${assetId(name)}`;
  const entry = manifest.items[index];
  await commit(
    [{ set: { collection: TRASH, id: trashId, data: { kind: "model", entry, index, deletedAt: new Date().toISOString() } } }],
    idToken,
  );
  await writeManifest(store, { version: 1, items: manifest.items.filter((e) => e.name !== name) });
  return { trashId };
}

/** Put a trashed model back where it was. Fails if a model with that name exists again. */
export async function restoreAsset(store: ManifestStore, trashId: string, idToken: string): Promise<{ name: string }> {
  if (!/^\d+-[A-Za-z0-9._-]+$/.test(trashId)) throw new Error("Invalid trash id");
  const doc = await getDocument(TRASH, trashId, idToken);
  const entry = doc?.kind === "model" ? parseManifestEntry(doc.entry) : null;
  if (!doc || !entry) throw new Error("Nothing to restore (already restored or emptied)");

  const manifest = await readManifest(store);
  if (manifest.items.some((e) => e.name === entry.name)) {
    throw new Error(`A model named ${entry.name} exists again — rename or delete it first`);
  }
  const items = [...manifest.items];
  const index = typeof doc.index === "number" ? doc.index : 0;
  items.splice(Math.min(Math.max(index, 0), items.length), 0, entry);
  await writeManifest(store, { version: 1, items });
  await commit([{ delete: { collection: TRASH, id: trashId } }], idToken);
  return { name: entry.name };
}
