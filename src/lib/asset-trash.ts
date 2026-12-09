/**
 * Deleting is reversible and instant: only the Firestore records move into the "trash"
 * collection — with the gallery position, for a model — while the files stay where they are
 * in Storage. A trashed model keeps its subcollections (animations, own backgrounds, settings) under
 * models/<id>, so restoring brings them back with it. Restoring moves the record back;
 * deleting forever (purgeTrash) removes the files and those subcollections too.
 *
 *   trash/<time>-<model id>               { kind: "model", entry, index, deletedAt }
 *   trash/anim-<time>-<model id>-<name>   { kind: "animation", entry, deletedAt }
 */

import { readManifest, writeManifest, parseManifestEntry, type ManifestStore } from "./asset-manifest.ts";
import {
  ANIMATIONS_FOLDER,
  MODELS_PATH,
  assetId,
  modelAnimationsCollection,
  modelBackgroundsCollection,
  modelSettingsCollection,
  storagePaths,
} from "./asset-paths.ts";
import { deleteObject, listObjects } from "./firebase-storage.ts";
import { commit, getDocument, listDocuments, queryCollectionGroup, type Write } from "./firestore-rest.ts";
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

export type TrashItem = {
  id: string;
  kind: "model" | "animation";
  /** Model: the .glb file name. Animation: the motion name. */
  name: string;
  /** Animation: the character (model id) it belongs to. */
  model: string | null;
  size: number | null;
  deletedAt: string;
  thumbnailUrl: string | null;
  /** Something with the same name is in the library again, so restoring would fail. */
  conflict: boolean;
};

type TrashDoc = { id: string; data: Record<string, unknown> };
type AnimationEntry = { model: string; name: string; path: string; size?: number };

function animationEntry(doc: TrashDoc): AnimationEntry | null {
  if (doc.data.kind !== "animation") return null;
  const entry = doc.data.entry as Partial<AnimationEntry> | undefined;
  return typeof entry?.model === "string" && typeof entry.name === "string" && typeof entry.path === "string"
    ? (entry as AnimationEntry)
    : null;
}

const modelEntry = (doc: TrashDoc) => (doc.data.kind === "model" ? parseManifestEntry(doc.data.entry) : null);

/** What is in the trash, newest first. */
export async function listTrash(idToken: string): Promise<TrashItem[]> {
  const [trash, models, animations] = await Promise.all([
    listDocuments(TRASH, idToken),
    listDocuments("models", idToken),
    queryCollectionGroup(ANIMATIONS_FOLDER, idToken),
  ]);
  const liveModels = new Set(models.map((d) => d.id));
  const liveAnimations = new Set(animations.map((d) => d.path)); // models/<id>/animations/<name>
  const items: TrashItem[] = [];
  for (const doc of trash) {
    const deletedAt = typeof doc.data.deletedAt === "string" ? doc.data.deletedAt : "";
    const model = modelEntry(doc);
    if (model) {
      items.push({
        id: doc.id,
        kind: "model",
        name: model.name,
        model: null,
        size: model.size,
        deletedAt,
        thumbnailUrl: model.thumbnail ? `${model.thumbnail.url}&v=${model.thumbnail.version}` : null,
        conflict: liveModels.has(assetId(model.name)),
      });
      continue;
    }
    const animation = animationEntry(doc);
    if (animation) {
      items.push({
        id: doc.id,
        kind: "animation",
        name: animation.name,
        model: animation.model,
        size: typeof animation.size === "number" ? animation.size : null,
        deletedAt,
        thumbnailUrl: null,
        conflict: liveAnimations.has(`${modelAnimationsCollection(animation.model)}/${animation.name}`),
      });
    }
  }
  return items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

/**
 * Delete trash items forever ("all" empties the trash): their records and their files in
 * Storage — a model with its thumbnail, animations and own backgrounds. Files that something else uses
 * again (a model or animation re-added under the same name, or another trash item of it)
 * are kept.
 */
export async function purgeTrash(ids: string[] | "all", idToken: string): Promise<{ purged: number; files: number }> {
  const all = await listDocuments(TRASH, idToken);
  const purge = new Set(ids === "all" ? all.map((d) => d.id) : all.filter((d) => ids.includes(d.id)).map((d) => d.id));
  const kept = () => all.filter((d) => !purge.has(d.id));
  const paths = new Set<string>();
  const writes: Write[] = [];

  // Models: the whole folder goes, with the records under models/<id> that point into it.
  const freed = new Set<string>();
  for (const doc of all.filter((d) => purge.has(d.id))) {
    const entry = modelEntry(doc);
    if (!entry) continue;
    const id = assetId(entry.name);
    if (freed.has(id)) continue;
    const inUse =
      kept().some((other) => modelEntry(other)?.name === entry.name) ||
      (await getDocument("models", id, idToken)) !== null;
    if (inUse) continue;
    freed.add(id);
    const files = storagePaths(entry.name);
    paths.add(files.model);
    paths.add(files.thumbnail);
    for (const path of await listObjects(`${files.folder}/${ANIMATIONS_FOLDER}/`, idToken)) paths.add(path);
    for (const path of await listObjects(`${files.backgrounds}/`, idToken)) paths.add(path);
    for (const collection of [modelAnimationsCollection(id), modelBackgroundsCollection(id), modelSettingsCollection(id)]) {
      for (const doc of await listDocuments(collection, idToken)) writes.push({ delete: { collection, id: doc.id } });
    }
  }
  // Trashed animations of those models have lost their files: they go too.
  for (const doc of all) {
    const entry = animationEntry(doc);
    if (entry && freed.has(entry.model)) purge.add(doc.id);
  }

  for (const doc of all.filter((d) => purge.has(d.id))) {
    const entry = animationEntry(doc);
    if (!entry || freed.has(entry.model) || !entry.path.startsWith(`${MODELS_PATH}/`)) continue;
    const inUse =
      kept().some((other) => animationEntry(other)?.path === entry.path) ||
      (await getDocument(modelAnimationsCollection(entry.model), entry.name, idToken)) !== null;
    if (!inUse) paths.add(entry.path);
  }

  // Files first: if a delete fails, the trash record stays and the purge can be retried.
  const list = [...paths];
  for (let i = 0; i < list.length; i += 8) {
    await Promise.all(list.slice(i, i + 8).map((path) => deleteObject(path, idToken)));
  }
  for (const id of purge) writes.push({ delete: { collection: TRASH, id } });
  await commit(writes, idToken);
  return { purged: purge.size, files: paths.size };
}
