/**
 * Preset backgrounds: images in public/assets/backgrounds, managed by
 * public/assets/backgrounds/backgrounds.json:
 *
 *   { "version": 1, "items": [ { "file": "winter-bg-01.jpg", "name": "Winter", "added": "<ISO>" }, ... ] }
 *
 * The order of `items` is the order in the viewer; `name` is the label (edit freely). The list
 * is kept in sync with the folder: new images are appended (named after the file), entries
 * whose file is gone are dropped. Unknown fields on an entry are kept.
 */

import { readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export const BACKGROUNDS_DIR = path.join(process.cwd(), "public", "assets", "backgrounds");
export const BACKGROUNDS_MANIFEST = "backgrounds.json";
const IMAGE = /\.(jpe?g|png|webp|avif)$/i;

type Entry = { file: string; name: string; added: string; [extra: string]: unknown };
type Manifest = { version: 1; items: Entry[] };

export type BackgroundPreset = { file: string; name: string; url: string };
export type BackgroundList = { items: BackgroundPreset[]; manifestError: string | null };

/** "winter-bg-01.jpg" → "Winter bg 01" */
const labelFor = (file: string) => {
  const words = file.replace(IMAGE, "").replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

async function readManifest(): Promise<Manifest> {
  const raw = await readFile(path.join(BACKGROUNDS_DIR, BACKGROUNDS_MANIFEST), "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    },
  );
  if (!raw.trim()) return { version: 1, items: [] };

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw new Error(`${BACKGROUNDS_MANIFEST} is not valid JSON: ${(error as Error).message}`);
  }
  const items = (data as { items?: unknown })?.items;
  if (!Array.isArray(items)) throw new Error(`${BACKGROUNDS_MANIFEST} must look like { "version": 1, "items": [...] }`);

  const seen = new Set<string>();
  const valid: Entry[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || typeof item.file !== "string" || seen.has(item.file)) continue;
    seen.add(item.file);
    valid.push({
      ...item,
      file: item.file,
      name: typeof item.name === "string" && item.name.trim() ? item.name : labelFor(item.file),
      added: typeof item.added === "string" ? item.added : new Date(0).toISOString(),
    });
  }
  return { version: 1, items: valid };
}

async function writeManifest(manifest: Manifest) {
  const target = path.join(BACKGROUNDS_DIR, BACKGROUNDS_MANIFEST);
  await writeFile(`${target}.part`, `${JSON.stringify(manifest, null, 2)}\n`);
  await rename(`${target}.part`, target);
}

/**
 * The presets in backgrounds.json order. With `persist`, the JSON is (re)written when it is
 * missing or out of sync with the folder. A broken JSON is reported, never overwritten.
 */
export async function listBackgrounds({ persist = false } = {}): Promise<BackgroundList> {
  const entries = await readdir(BACKGROUNDS_DIR, { withFileTypes: true }).catch(() => []);
  const files = entries.filter((e) => e.isFile() && IMAGE.test(e.name)).map((e) => e.name);
  const onDisk = new Set(files);

  let manifestError: string | null = null;
  const manifest = await readManifest().catch((error: Error) => {
    manifestError = error.message;
    return null;
  });

  const kept = (manifest?.items ?? []).filter((e) => onDisk.has(e.file));
  const known = new Set(kept.map((e) => e.file));
  const added = await Promise.all(
    files
      .filter((f) => !known.has(f))
      .sort((a, b) => a.localeCompare(b))
      .map(async (file): Promise<Entry> => {
        const { mtime } = await stat(path.join(BACKGROUNDS_DIR, file));
        return { file, name: labelFor(file), added: mtime.toISOString() };
      }),
  );
  const items = [...kept, ...added];

  const changed = manifest !== null && (added.length > 0 || kept.length !== manifest.items.length);
  if (persist && changed) {
    await writeManifest({ version: 1, items }).catch(() => {});
  }

  return {
    items: items.map((e) => ({ file: e.file, name: e.name, url: `/assets/backgrounds/${encodeURIComponent(e.file)}` })),
    manifestError,
  };
}
