/**
 * Preset backgrounds: images in Storage under assets/backgrounds/, listed (in viewer order,
 * with editable labels and their download links) in the Firestore collection "backgrounds":
 *
 *   { file: "winter-bg-01.jpg", name: "Winter", added: "<ISO>", url: "https://…", order: 0 }
 *
 * To add one, upload the image to assets/backgrounds/ (Firebase console): the next listing
 * picks it up (named after the file). Entries whose file is gone are dropped. Unknown fields
 * on an entry are kept.
 */

import type { ListStore } from "./asset-manifest.ts";
import { BACKGROUNDS_PATH } from "./asset-paths.ts";
import { listObjects, statObject } from "./firebase-storage.ts";

const IMAGE = /\.(jpe?g|png|webp|avif)$/i;

export type BackgroundEntry = { file: string; name: string; added: string; url: string; [extra: string]: unknown };

export type BackgroundPreset = { file: string; name: string; url: string };
export type BackgroundList = { items: BackgroundPreset[]; manifestError: string | null };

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

/**
 * The presets in stored order. With `persist`, the store is updated when it is out of sync
 * with the Storage folder. A store that can't be read is reported, never overwritten.
 */
export async function listBackgrounds(
  store: ListStore<BackgroundEntry>,
  idToken: string,
  { persist = false } = {},
): Promise<BackgroundList> {
  let manifestError: string | null = null;
  const [stored, paths] = await Promise.all([
    store.read().catch((error: Error) => {
      manifestError = error.message;
      return null;
    }),
    listObjects(`${BACKGROUNDS_PATH}/`, idToken).catch((error: Error) => {
      manifestError ??= error.message;
      return null;
    }),
  ]);
  // Without the folder listing nothing can be reconciled: show what is stored.
  if (paths === null) return { items: (stored ?? []).map(toPreset), manifestError };

  const files = paths.map((p) => p.slice(BACKGROUNDS_PATH.length + 1)).filter((f) => IMAGE.test(f));
  const onStorage = new Set(files);
  const kept = (stored ?? []).filter((e) => onStorage.has(e.file));
  const known = new Set(kept.map((e) => e.file));
  const added = (
    await Promise.all(
      files
        .filter((f) => !known.has(f))
        .sort((a, b) => a.localeCompare(b))
        .map(async (file): Promise<BackgroundEntry | null> => {
          const object = await statObject(`${BACKGROUNDS_PATH}/${file}`, idToken).catch(() => null);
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
