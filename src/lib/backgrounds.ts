/**
 * Background images, in two scopes:
 *
 *   shared      Storage assets/backgrounds/<file>                Firestore backgrounds/<file>
 *   per model   Storage assets/models/<id>/backgrounds/<file>    Firestore models/<id>/backgrounds/<file>
 *
 * Shared backgrounds are offered with every model; a model's own ones only with that model
 * (and its first one is what the model opens with). Each Firestore list is ordered and named:
 *
 *   { file: "winter-bg-01.jpg", name: "Winter", added: "<ISO>", url: "https://…", order: 0 }
 *
 * Images can be uploaded from the app (the Backgrounds page, or a model's Background card) or
 * straight into the Storage folder (Firebase console): the next listing picks those up (named
 * after the file). Entries whose file is gone are dropped. Unknown fields on an entry are kept.
 * Erasable TypeScript, Node-compatible.
 */

import type { ListStore } from "./asset-manifest.ts";
import { BACKGROUNDS_PATH, assetNameFromId, storagePaths } from "./asset-paths.ts";
import { deleteObject, listObjects, statObject, uploadObject } from "./firebase-storage.ts";
import { getDocument, listDocuments, queryCollectionGroup } from "./firestore-rest.ts";

const IMAGE = /\.(jpe?g|png|webp|avif)$/i;

/**
 * Uploads bigger than this are refused: a 4K JPEG is a few MB, and the proxy only buffers
 * 10 MB of a request body (next.config proxyClientMaxBodySize).
 */
export const MAX_BACKGROUND_BYTES = 9 * 1024 * 1024;

export type BackgroundEntry = { file: string; name: string; added: string; url: string; [extra: string]: unknown };

export type BackgroundPreset = { file: string; name: string; url: string };
export type BackgroundList = { items: BackgroundPreset[]; manifestError: string | null };

/** Which list: the shared one (model null) or one model's own (its asset id). */
export type BackgroundScope = { model: string | null };

/** The Storage folder of a scope's images. */
export const backgroundsFolder = ({ model }: BackgroundScope) =>
  model ? storagePaths(assetNameFromId(model)).backgrounds : BACKGROUNDS_PATH;

/** "winter-bg-01.jpg" → "Winter bg 01" */
const labelFor = (file: string) => {
  const words = file.replace(IMAGE, "").replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Validate one stored entry (a missing label falls back to the file name). */
export function parseBackgroundEntry(item: unknown): BackgroundEntry | null {
  if (!item || typeof item !== "object") return null;
  const raw = item as Record<string, unknown>;
  if (typeof raw.file !== "string" || typeof raw.url !== "string") return null;
  return {
    ...raw,
    file: raw.file,
    url: raw.url,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name : labelFor(raw.file),
    added: typeof raw.added === "string" ? raw.added : new Date(0).toISOString(),
  };
}

/** A model scope must name a model in the library. */
export async function assertScope(scope: BackgroundScope, idToken: string): Promise<void> {
  if (scope.model === null) return;
  if (!/^[A-Za-z0-9._-]+$/.test(scope.model) || scope.model.startsWith(".")) throw new Error("Invalid model id");
  if (!(await getDocument("models", scope.model, idToken))) throw new Error(`No model "${scope.model}" in the library`);
}

/**
 * A scope's backgrounds in stored order. With `persist`, the store is updated when it is out
 * of sync with the Storage folder. A store that can't be read is reported, never overwritten.
 */
export async function listBackgrounds(
  store: ListStore<BackgroundEntry>,
  folder: string,
  idToken: string,
  { persist = false } = {},
): Promise<BackgroundList> {
  let manifestError: string | null = null;
  const [stored, paths] = await Promise.all([
    store.read().catch((error: Error) => {
      manifestError = error.message;
      return null;
    }),
    listObjects(`${folder}/`, idToken).catch((error: Error) => {
      manifestError ??= error.message;
      return null;
    }),
  ]);
  // Without the folder listing nothing can be reconciled: show what is stored.
  if (paths === null) return { items: (stored ?? []).map(toPreset), manifestError };

  const files = paths.map((p) => p.slice(folder.length + 1)).filter((f) => IMAGE.test(f));
  const onStorage = new Set(files);
  const kept = (stored ?? []).filter((e) => onStorage.has(e.file));
  const known = new Set(kept.map((e) => e.file));
  const added = (
    await Promise.all(
      files
        .filter((f) => !known.has(f))
        .sort((a, b) => a.localeCompare(b))
        .map(async (file): Promise<BackgroundEntry | null> => {
          const object = await statObject(`${folder}/${file}`, idToken).catch(() => null);
          return object && { file, name: labelFor(file), added: object.updated, url: object.url };
        }),
    )
  ).filter((e) => e !== null);
  const items = [...kept, ...added];

  const changed = stored !== null && (added.length > 0 || kept.length !== stored.length);
  if (persist && changed) {
    await store.write(items).catch(() => {});
  }
  return { items: items.map(toPreset), manifestError };
}

const toPreset = (e: BackgroundEntry): BackgroundPreset => ({ file: e.file, name: e.name, url: e.url });

/**
 * Every library model that has backgrounds of its own, with them (in order), by model id.
 * Read from the index only (a model's Background card reconciles with its Storage folder).
 */
export async function listModelBackgrounds(idToken: string): Promise<{ model: string; items: BackgroundPreset[] }[]> {
  const [docs, models] = await Promise.all([
    queryCollectionGroup("backgrounds", idToken), // also matches the shared top-level list: filtered below
    listDocuments("models", idToken),
  ]);
  const live = new Set(models.map((d) => d.id));
  const byModel = new Map<string, { order: number; entry: BackgroundEntry }[]>();
  for (const { path, data } of docs) {
    const model = /^models\/([^/]+)\/backgrounds\/[^/]+$/.exec(path)?.[1];
    const entry = model && live.has(model) ? parseBackgroundEntry(data) : null;
    if (!model || !entry) continue;
    const order = typeof data.order === "number" ? data.order : Number.MAX_SAFE_INTEGER;
    delete entry.order;
    byModel.set(model, [...(byModel.get(model) ?? []), { order, entry }]);
  }
  return [...byModel]
    .map(([model, list]) => ({
      model,
      items: list.sort((a, b) => a.order - b.order || a.entry.file.localeCompare(b.entry.file)).map((e) => toPreset(e.entry)),
    }))
    .sort((a, b) => a.model.localeCompare(b.model));
}

/** The image type from the file's first bytes (the browser's MIME type isn't trusted). */
function imageType(bytes: Uint8Array): { ext: string; type: string } | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { ext: "jpg", type: "image/jpeg" };
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return { ext: "png", type: "image/png" };
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { ext: "webp", type: "image/webp" };
  if (ascii(4, 8) === "ftyp" && /^avi[fs]$/.test(ascii(8, 12))) return { ext: "avif", type: "image/avif" };
  return null;
}

/** "My Photo (2).JPG" → "my-photo-2" */
const slug = (name: string) =>
  name
    .replace(/\.[^.]*$/, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "background";

const cleanName = (name: string) => name.trim().replace(/\s+/g, " ").slice(0, 80);

/**
 * Upload an image to a scope: stored under a file name made from `fileName` (made unique in
 * the folder) and put first in the list. Returns the new entry.
 */
export async function addBackground(
  store: ListStore<BackgroundEntry>,
  scope: BackgroundScope,
  upload: { data: Uint8Array; fileName: string; name?: string },
  idToken: string,
): Promise<BackgroundPreset> {
  if (upload.data.byteLength === 0) throw new Error("The file is empty");
  if (upload.data.byteLength > MAX_BACKGROUND_BYTES) throw new Error("Images up to 9 MB");
  const type = imageType(upload.data);
  if (!type) throw new Error("Use a JPEG, PNG, WebP or AVIF image");
  await assertScope(scope, idToken);

  const folder = backgroundsFolder(scope);
  const taken = new Set((await listObjects(`${folder}/`, idToken)).map((p) => p.slice(folder.length + 1)));
  const base = slug(upload.fileName);
  let file = `${base}.${type.ext}`;
  for (let n = 2; taken.has(file); n++) file = `${base}-${n}.${type.ext}`;

  const object = await uploadObject(`${folder}/${file}`, upload.data, type.type, idToken);
  const entry: BackgroundEntry = {
    file,
    name: cleanName(upload.name ?? "") || labelFor(file),
    added: object.updated,
    url: object.url,
  };
  const items = await store.read();
  await store.write([entry, ...items.filter((e) => e.file !== file)]);
  return toPreset(entry);
}

async function entries(store: ListStore<BackgroundEntry>, scope: BackgroundScope, idToken: string) {
  await assertScope(scope, idToken);
  return store.read();
}

/** Change the label shown for a background. */
export async function renameBackground(
  store: ListStore<BackgroundEntry>,
  scope: BackgroundScope,
  file: string,
  name: string,
  idToken: string,
): Promise<BackgroundPreset> {
  const label = cleanName(name);
  if (!label) throw new Error("Enter a name");
  const items = await entries(store, scope, idToken);
  const entry = items.find((e) => e.file === file);
  if (!entry) throw new Error(`No background "${file}"`);
  const renamed = { ...entry, name: label };
  await store.write(items.map((e) => (e.file === file ? renamed : e)));
  return toPreset(renamed);
}

/**
 * Apply a new order. `order` must name only backgrounds that exist; those it leaves out keep
 * their relative order after the ones it lists.
 */
export async function reorderBackgrounds(
  store: ListStore<BackgroundEntry>,
  scope: BackgroundScope,
  order: string[],
  idToken: string,
): Promise<void> {
  const items = await entries(store, scope, idToken);
  const byFile = new Map(items.map((e) => [e.file, e]));
  const unknown = order.filter((file) => !byFile.has(file));
  if (unknown.length > 0) throw new Error(`Unknown background(s): ${unknown.join(", ")}`);
  if (new Set(order).size !== order.length) throw new Error("Order contains duplicates");
  const listed = new Set(order);
  await store.write([...order.map((file) => byFile.get(file)!), ...items.filter((e) => !listed.has(e.file))]);
}

/** Delete a background for good: its image in Storage and its entry. */
export async function deleteBackground(
  store: ListStore<BackgroundEntry>,
  scope: BackgroundScope,
  file: string,
  idToken: string,
): Promise<void> {
  if (!IMAGE.test(file) || file.includes("/")) throw new Error("Invalid background file");
  const items = await entries(store, scope, idToken);
  await deleteObject(`${backgroundsFolder(scope)}/${file}`, idToken); // file first: a failure keeps the entry
  await store.write(items.filter((e) => e.file !== file));
}
