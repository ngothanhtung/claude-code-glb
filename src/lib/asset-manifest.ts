/**
 * public/assets/models/data.json — the hand-arrangeable index of the model library.
 *
 *   { "version": 1, "items": [ { "name": "model.glb", "size": 123, "added": "<ISO>", ... }, ... ] }
 *
 * The order of `items` is the gallery order. Entries are kept in sync with the folder:
 * files that disappear are dropped, new files are inserted at the top (newest first).
 * Node built-ins and erasable TypeScript only, so the CLI can import it directly.
 */

import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const MANIFEST_FILE = "data.json";

export type ManifestEntry = {
  name: string;
  size: number;
  /** When the model was added to the library (ISO 8601). */
  added: string;
  generator?: string;
};

export type Manifest = { version: 1; items: ManifestEntry[] };

/** A file found on disk, as seen by the sync. */
export type DiskFile = { name: string; size: number; mtime: Date };

/**
 * Read data.json. A missing or empty file is an empty manifest; a file that exists but
 * isn't valid JSON throws, so a broken hand edit is reported instead of silently overwritten.
 */
export async function readManifest(dir: string): Promise<Manifest> {
  const raw = await readFile(path.join(dir, MANIFEST_FILE), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  if (!raw.trim()) return { version: 1, items: [] };

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw new Error(`${MANIFEST_FILE} is not valid JSON: ${(error as Error).message}`);
  }
  const items = (data as { items?: unknown })?.items;
  if (!Array.isArray(items)) throw new Error(`${MANIFEST_FILE} must look like { "version": 1, "items": [...] }`);

  const seen = new Set<string>();
  const valid: ManifestEntry[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || typeof item.name !== "string" || seen.has(item.name)) continue;
    seen.add(item.name);
    const rest = { ...item };
    delete rest.source; // download links are no longer stored
    valid.push({
      ...rest,
      name: item.name,
      size: typeof item.size === "number" ? item.size : 0,
      added: typeof item.added === "string" ? item.added : new Date(0).toISOString(),
    });
  }
  return { version: 1, items: valid };
}

/** Atomic write (temp file + rename), pretty-printed so it diffs and hand-edits well. */
export async function writeManifest(dir: string, manifest: Manifest): Promise<void> {
  const target = path.join(dir, MANIFEST_FILE);
  const temp = `${target}.part`;
  await writeFile(temp, `${JSON.stringify(manifest, null, 2)}\n`);
  await rename(temp, target);
}

/** Reconcile the manifest with the files on disk. Returns the new manifest and whether it changed. */
export function syncManifest(manifest: Manifest, files: DiskFile[]): { manifest: Manifest; changed: boolean } {
  const onDisk = new Map(files.map((f) => [f.name, f]));
  let changed = false;

  const kept: ManifestEntry[] = [];
  for (const entry of manifest.items) {
    const file = onDisk.get(entry.name);
    if (!file) {
      changed = true; // file was deleted
      continue;
    }
    if (entry.size !== file.size) {
      changed = true; // file was replaced
      kept.push({ ...entry, size: file.size });
    } else {
      kept.push(entry);
    }
  }

  const known = new Set(kept.map((e) => e.name));
  const added = files
    .filter((f) => !known.has(f.name))
    .sort((a, b) => b.mtime.getTime() - a.mtime.getTime())
    .map((f): ManifestEntry => ({ name: f.name, size: f.size, added: f.mtime.toISOString() }));
  if (added.length > 0) changed = true;

  return { manifest: { version: 1, items: [...added, ...kept] }, changed };
}

/** Add (at the top) or update an entry — used right after a download. */
export async function upsertManifestEntry(dir: string, entry: ManifestEntry): Promise<void> {
  const manifest = await readManifest(dir);
  const existing = manifest.items.find((e) => e.name === entry.name);
  const items = existing
    ? manifest.items.map((e) => (e.name === entry.name ? { ...e, ...entry, added: e.added } : e))
    : [entry, ...manifest.items];
  await writeManifest(dir, { version: 1, items });
}

/**
 * Apply a new order. `order` must name only entries that exist; entries it leaves out keep
 * their relative order after the ones it lists (so a stale client can't drop new files).
 */
export async function reorderManifest(dir: string, order: string[]): Promise<Manifest> {
  const manifest = await readManifest(dir);
  const byName = new Map(manifest.items.map((e) => [e.name, e]));
  const unknown = order.filter((name) => !byName.has(name));
  if (unknown.length > 0) throw new Error(`Unknown asset(s): ${unknown.join(", ")}`);
  if (new Set(order).size !== order.length) throw new Error("Order contains duplicates");

  const listed = new Set(order);
  const items = [...order.map((name) => byName.get(name)!), ...manifest.items.filter((e) => !listed.has(e.name))];
  const next: Manifest = { version: 1, items };
  await writeManifest(dir, next);
  return next;
}
