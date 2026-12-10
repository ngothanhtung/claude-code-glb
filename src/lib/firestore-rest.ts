/**
 * A small Firestore client over the REST API, called with the signed-in user's Firebase ID
 * token — so the security rules apply exactly as they would in the browser, and the server
 * needs no service-account key.
 */

import { firebaseProjectId } from "./firebase-config.ts";

type Value =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { arrayValue: { values?: Value[] } }
  | { mapValue: { fields?: Record<string, Value> } };

type Doc = { name: string; fields?: Record<string, Value> };

const root = () => `projects/${firebaseProjectId()}/databases/(default)/documents`;
const API = "https://firestore.googleapis.com/v1";

function encode(value: unknown): Value {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (typeof value === "string") return { stringValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  if (typeof value === "object") return { mapValue: { fields: encodeFields(value as Record<string, unknown>) } };
  throw new Error(`Cannot store a ${typeof value} in Firestore`);
}

function encodeFields(data: Record<string, unknown>): Record<string, Value> {
  return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined).map(([k, v]) => [k, encode(v)]));
}

function decode(value: Value): unknown {
  if ("nullValue" in value) return null;
  if ("booleanValue" in value) return value.booleanValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return value.doubleValue;
  if ("stringValue" in value) return value.stringValue;
  if ("timestampValue" in value) return value.timestampValue;
  if ("arrayValue" in value) return (value.arrayValue.values ?? []).map(decode);
  if ("mapValue" in value) return decodeFields(value.mapValue.fields ?? {});
  return null; // bytes, references, geo points: not used here
}

const decodeFields = (fields: Record<string, Value>) =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decode(v)]));

async function call<T>(url: string, token: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (body as { error?: { message?: string } } | null)?.error?.message ?? `HTTP ${res.status}`;
    throw new Error(`Firestore: ${message}`);
  }
  return body as T;
}

/** Every document of a collection (top-level, or a subcollection path like "models/<id>/animations"). */
export async function listDocuments(
  collection: string,
  token: string,
): Promise<{ id: string; data: Record<string, unknown> }[]> {
  const docs: { id: string; data: Record<string, unknown> }[] = [];
  let pageToken = "";
  do {
    const url = `${API}/${root()}/${collection}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const page = await call<{ documents?: Doc[]; nextPageToken?: string }>(url, token);
    for (const doc of page.documents ?? []) {
      docs.push({ id: doc.name.slice(doc.name.lastIndexOf("/") + 1), data: decodeFields(doc.fields ?? {}) });
    }
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);
  return docs;
}

export type Write =
  /** Create or replace the whole document. */
  | { set: { collection: string; id: string; data: Record<string, unknown> } }
  /** Change only the given top-level fields; requires an existing document unless upsert is requested. */
  | { patch: { collection: string; id: string; data: Record<string, unknown>; upsert?: boolean } }
  | { delete: { collection: string; id: string } };

/** Apply writes atomically (in chunks of 500, Firestore's per-commit limit). */
export async function commit(writes: Write[], token: string): Promise<void> {
  const base = root();
  for (let i = 0; i < writes.length; i += 500) {
    const chunk = writes.slice(i, i + 500).map((w) => {
      if ("set" in w) return { update: { name: `${base}/${w.set.collection}/${w.set.id}`, fields: encodeFields(w.set.data) } };
      if ("patch" in w) {
        return {
          update: { name: `${base}/${w.patch.collection}/${w.patch.id}`, fields: encodeFields(w.patch.data) },
          updateMask: { fieldPaths: Object.keys(w.patch.data).map((k) => `\`${k.replace(/`/g, "\\`")}\``) },
          ...(!w.patch.upsert && { currentDocument: { exists: true } }),
        };
      }
      return { delete: `${base}/${w.delete.collection}/${w.delete.id}` };
    });
    await call(`${API}/${base}:commit`, token, { method: "POST", body: JSON.stringify({ writes: chunk }) });
  }
}

/** One document's fields, or null if it doesn't exist. */
export async function getDocument(collection: string, id: string, token: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(`${API}/${root()}/${collection}/${encodeURIComponent(id)}`, {
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (body as { error?: { message?: string } } | null)?.error?.message ?? `HTTP ${res.status}`;
    throw new Error(`Firestore: ${message}`);
  }
  return decodeFields((body as Doc).fields ?? {});
}

/** The documents of a collection whose `field` equals `value`. */
export async function queryEquals(
  collection: string,
  field: string,
  value: string,
  token: string,
): Promise<{ id: string; data: Record<string, unknown> }[]> {
  const rows = await call<{ document?: Doc }[]>(`${API}/${root()}:runQuery`, token, {
    method: "POST",
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: collection }],
        where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: encode(value) } },
      },
    }),
  });
  return rows
    .filter((row): row is { document: Doc } => row.document !== undefined)
    .map(({ document }) => ({
      id: document.name.slice(document.name.lastIndexOf("/") + 1),
      data: decodeFields(document.fields ?? {}),
    }));
}

/**
 * Every document of every collection named `collectionId`, wherever it sits (a collection
 * group: e.g. the "animations" subcollection of every model). `path` is relative to the
 * database root, e.g. "models/<id>/animations/<name>".
 */
export async function queryCollectionGroup(
  collectionId: string,
  token: string,
): Promise<{ path: string; id: string; data: Record<string, unknown> }[]> {
  const rows = await call<{ document?: Doc }[]>(`${API}/${root()}:runQuery`, token, {
    method: "POST",
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId, allDescendants: true }] } }),
  });
  const prefix = `${root()}/`;
  return rows
    .filter((row): row is { document: Doc } => row.document !== undefined)
    .map(({ document }) => ({
      path: document.name.slice(prefix.length),
      id: document.name.slice(document.name.lastIndexOf("/") + 1),
      data: decodeFields(document.fields ?? {}),
    }));
}

/** The `limit` documents of a collection with the highest `field` (newest first, for a timestamp). */
export async function queryLatest(
  collection: string,
  field: string,
  limit: number,
  token: string,
): Promise<{ id: string; data: Record<string, unknown> }[]> {
  const rows = await call<{ document?: Doc }[]>(`${API}/${root()}:runQuery`, token, {
    method: "POST",
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: collection }],
        orderBy: [{ field: { fieldPath: field }, direction: "DESCENDING" }],
        limit,
      },
    }),
  });
  return rows
    .filter((row): row is { document: Doc } => row.document !== undefined)
    .map(({ document }) => ({
      id: document.name.slice(document.name.lastIndexOf("/") + 1),
      data: decodeFields(document.fields ?? {}),
    }));
}

/**
 * One page of a collection sorted by `field` ascending (ties by document id): `limit` documents
 * after skipping `offset`. Documents without `field` are not included (Firestore leaves them
 * out of any query ordered by it).
 */
export async function queryPage(
  collection: string,
  field: string,
  offset: number,
  limit: number,
  token: string,
): Promise<{ id: string; data: Record<string, unknown> }[]> {
  const rows = await call<{ document?: Doc }[]>(`${API}/${root()}:runQuery`, token, {
    method: "POST",
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: collection }],
        orderBy: [
          { field: { fieldPath: field }, direction: "ASCENDING" },
          { field: { fieldPath: "__name__" }, direction: "ASCENDING" },
        ],
        offset,
        limit,
      },
    }),
  });
  return rows
    .filter((row): row is { document: Doc } => row.document !== undefined)
    .map(({ document }) => ({
      id: document.name.slice(document.name.lastIndexOf("/") + 1),
      data: decodeFields(document.fields ?? {}),
    }));
}

/**
 * How many documents a collection has (an aggregation: no documents are sent). With `field`,
 * only those that have it — the ones `queryPage` can return.
 */
export async function countDocuments(collection: string, token: string, field?: string): Promise<number> {
  const rows = await call<{ result?: { aggregateFields?: Record<string, Value> } }[]>(
    `${API}/${root()}:runAggregationQuery`,
    token,
    {
      method: "POST",
      body: JSON.stringify({
        structuredAggregationQuery: {
          structuredQuery: {
            from: [{ collectionId: collection }],
            ...(field && { orderBy: [{ field: { fieldPath: field }, direction: "ASCENDING" }] }),
          },
          aggregations: [{ alias: "total", count: {} }],
        },
      }),
    },
  );
  const total = rows[0]?.result?.aggregateFields?.total;
  return total ? Number(decode(total)) : 0;
}

/** Firestore document ids can't contain "/" or be "." / ".." / "__…__". */
export function isValidDocumentId(id: string): boolean {
  return id.length > 0 && id.length <= 1500 && !id.includes("/") && id !== "." && id !== ".." && !/^__.*__$/.test(id);
}
