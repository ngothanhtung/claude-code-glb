import { parseManifestEntry, type ListStore, type ManifestStore } from "./asset-manifest.ts";
import { assetId, modelBackgroundsCollection } from "./asset-paths.ts";
import { parseBackgroundEntry, type BackgroundEntry, type BackgroundScope } from "./backgrounds.ts";
import { commit, countDocuments, isValidDocumentId, listDocuments, queryPage, type Write } from "./firestore-rest.ts";

/**
 * Ordered lists in Firestore, one document per item with an `order` field:
 *
 *   models/<model id>                     { name, size, added, modified, url, generator?, thumbnail?, order }
 *   backgrounds/<file name>               { file, name, added, url, order }   shared backgrounds
 *   models/<model id>/backgrounds/<file>  { file, name, added, url, order }   a model's own
 *
 * Reads and writes run as the signed-in user (their ID token), so firestore.rules applies.
 * Edit `order` (or a background's `name`) in the Firebase console to rearrange by hand.
 * Node-compatible (the CLI uses it too).
 */
function orderedCollection<T extends Record<string, unknown>>(
  collection: string,
  token: string,
  idOf: (item: T) => string,
  parse: (data: unknown) => T | null,
): ListStore<T> {
  let knownIds: Set<string> | null = null; // from the last read, so a write needn't list again

  const write = async (items: T[]) => {
    const ids = items.map(idOf);
    const bad = ids.find((id) => !isValidDocumentId(id));
    if (bad !== undefined) throw new Error(`"${bad}" can't be used as a Firestore document id`);

    const existing = knownIds ?? new Set((await listDocuments(collection, token)).map((d) => d.id));
    const keep = new Set(ids);
    const writes: Write[] = [
      ...items.map((item, order) => ({ set: { collection, id: idOf(item), data: { ...item, order } } })),
      ...[...existing].filter((id) => !keep.has(id)).map((id) => ({ delete: { collection, id } })),
    ];
    await commit(writes, token);
    knownIds = keep;
  };

  const toItems = (docs: { data: Record<string, unknown> }[]) =>
    docs
      .map(({ data }) => {
        const rest = { ...data };
        delete rest.order;
        return parse(rest);
      })
      .filter((item): item is T => item !== null);

  const read = async (): Promise<T[]> => {
    const docs = await listDocuments(collection, token);
    knownIds = new Set(docs.map((d) => d.id));
    return toItems(docs.sort((a, b) => order(a.data) - order(b.data) || a.id.localeCompare(b.id)));
  };

  /** Only the requested documents are fetched, unless some lack `order` (see below). */
  const readPage = async (offset: number, limit: number) => {
    const [total, ordered, docs] = await Promise.all([
      countDocuments(collection, token),
      countDocuments(collection, token, "order"),
      queryPage(collection, "order", offset, limit, token),
    ]);
    if (ordered === total) return { items: toItems(docs), total };
    // A document added by hand without `order` sorts last in `read` but is invisible to an
    // ordered query: page the full list instead so the two always agree.
    const items = await read();
    return { items: items.slice(offset, offset + limit), total: items.length };
  };

  return { read, readPage, write };
}

const order = (data: Record<string, unknown>) => (typeof data.order === "number" ? data.order : Number.MAX_SAFE_INTEGER);

/** The model library, in gallery order. */
export function modelsStore(token: string): ManifestStore {
  return orderedCollection("models", token, (e) => assetId(e.name), parseManifestEntry);
}

/** The shared backgrounds (or, with a model, that model's own), in viewer order. */
export function backgroundsStore(token: string, scope: BackgroundScope = { model: null }): ListStore<BackgroundEntry> {
  const collection = scope.model ? modelBackgroundsCollection(scope.model) : "backgrounds";
  return orderedCollection(collection, token, (e) => e.file, parseBackgroundEntry);
}
