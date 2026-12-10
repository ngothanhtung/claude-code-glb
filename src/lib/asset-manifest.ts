/**
 * The model library index: one entry per model, in gallery order, with the download links of
 * its files in Storage. Kept in Firestore (collection "models", see manifest-store.ts); this
 * file only knows a `ListStore`, so it stays free of network code. Erasable TypeScript only,
 * so the CLI can import it directly.
 */

export type ManifestEntry = {
  name: string;
  size: number;
  /** When the model was added to the library (ISO 8601). */
  added: string;
  /** Last upload of the .glb (ISO 8601). */
  modified: string;
  /** Download link of the .glb in Storage. */
  url: string;
  generator?: string;
  /** The gallery thumbnail; `version` changes whenever it is re-rendered. */
  thumbnail?: { url: string; version: number } | null;
};

export type Manifest = { version: 1; items: ManifestEntry[] };

/** An ordered list persisted somewhere (Firestore): read it all, write it all back. */
export type ListStore<T> = {
  read(): Promise<T[]>;
  /** `limit` items after skipping `offset`, in the same order as `read`, and the list's length. */
  readPage(offset: number, limit: number): Promise<{ items: T[]; total: number }>;
  write(items: T[]): Promise<void>;
};

export type ManifestStore = ListStore<ManifestEntry>;

/** Validate one stored entry; unknown fields are kept, `source` (old download links) dropped. */
export function parseManifestEntry(item: unknown): ManifestEntry | null {
  if (!item || typeof item !== "object") return null;
  const raw = item as Record<string, unknown>;
  if (typeof raw.name !== "string" || typeof raw.url !== "string") return null;
  const rest = { ...raw };
  delete rest.source;
  const thumb = raw.thumbnail as { url?: unknown; version?: unknown } | null | undefined;
  return {
    ...rest,
    name: raw.name,
    url: raw.url,
    size: typeof raw.size === "number" ? raw.size : 0,
    added: typeof raw.added === "string" ? raw.added : new Date(0).toISOString(),
    modified: typeof raw.modified === "string" ? raw.modified : new Date(0).toISOString(),
    thumbnail:
      thumb && typeof thumb.url === "string" && typeof thumb.version === "number"
        ? { url: thumb.url, version: thumb.version }
        : null,
  };
}

export async function readManifest(store: ManifestStore): Promise<Manifest> {
  return { version: 1, items: await store.read() };
}

export async function writeManifest(store: ManifestStore, manifest: Manifest): Promise<void> {
  await store.write(manifest.items);
}

/** Add (at the top) or update an entry — used right after a download. */
export async function upsertManifestEntry(store: ManifestStore, entry: ManifestEntry): Promise<void> {
  const manifest = await readManifest(store);
  const existing = manifest.items.find((e) => e.name === entry.name);
  // A replaced file keeps its place, its "added" date and (until re-rendered) nothing stale:
  // the caller passes `thumbnail: null` when the old one no longer matches.
  const items = existing
    ? manifest.items.map((e) => (e.name === entry.name ? { ...e, ...entry, added: e.added } : e))
    : [entry, ...manifest.items];
  await writeManifest(store, { version: 1, items });
}

/**
 * Apply a new order. `order` must name only entries that exist; entries it leaves out keep
 * their relative order after the ones it lists (so a stale client can't drop new files).
 */
export async function reorderManifest(store: ManifestStore, order: string[]): Promise<Manifest> {
  const manifest = await readManifest(store);
  const byName = new Map(manifest.items.map((e) => [e.name, e]));
  const unknown = order.filter((name) => !byName.has(name));
  if (unknown.length > 0) throw new Error(`Unknown asset(s): ${unknown.join(", ")}`);
  if (new Set(order).size !== order.length) throw new Error("Order contains duplicates");

  const listed = new Set(order);
  const items = [...order.map((name) => byName.get(name)!), ...manifest.items.filter((e) => !listed.has(e.name))];
  const next: Manifest = { version: 1, items };
  await writeManifest(store, next);
  return next;
}
