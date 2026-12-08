/**
 * Cloud Storage for Firebase over its REST API, called with the signed-in user's Firebase ID
 * token (so storage.rules applies, and no service-account key is needed). Shared by the
 * Next.js server and the CLI: erasable TypeScript, Node built-ins only.
 *
 * Every object gets a download token on upload; `downloadUrl()` turns it into the
 * https://firebasestorage.googleapis.com/... link the browser loads files from.
 */

import { storageBucket } from "./firebase-config.ts";

const API = "https://firebasestorage.googleapis.com/v0/b";

export type StoredObject = {
  /** Path in the bucket, e.g. "assets/models/<id>/<id>.glb". */
  path: string;
  size: number;
  /** Last change (ISO 8601). */
  updated: string;
  md5Hash: string;
  contentType: string;
  /** Public download link (anyone holding it can read the file). */
  url: string;
};

type Metadata = {
  name: string;
  size: string;
  updated: string;
  md5Hash?: string;
  contentType?: string;
  downloadTokens?: string;
};

const objectEndpoint = (path: string) => `${API}/${storageBucket()}/o/${encodeURIComponent(path)}`;

/** The browser-facing link for an object and one of its download tokens. */
export const downloadUrl = (path: string, token: string) => `${objectEndpoint(path)}?alt=media&token=${encodeURIComponent(token)}`;

async function failure(res: Response, what: string): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  return new Error(`Storage ${what}: ${body?.error?.message ?? `HTTP ${res.status}`}`);
}

function toObject(meta: Metadata): StoredObject {
  const token = meta.downloadTokens?.split(",")[0];
  if (!token) throw new Error(`Storage: ${meta.name} has no download token`);
  return {
    path: meta.name,
    size: Number(meta.size),
    updated: meta.updated,
    md5Hash: meta.md5Hash ?? "",
    contentType: meta.contentType ?? "application/octet-stream",
    url: downloadUrl(meta.name, token),
  };
}

/** Upload (or replace) one object. `body` may be a Blob from fs.openAsBlob, so big files stream. */
export async function uploadObject(
  path: string,
  body: Blob | Uint8Array,
  contentType: string,
  idToken: string,
): Promise<StoredObject> {
  const res = await fetch(`${API}/${storageBucket()}/o?name=${encodeURIComponent(path)}`, {
    method: "POST",
    headers: { Authorization: `Firebase ${idToken}`, "Content-Type": contentType },
    body: body instanceof Blob ? body : new Blob([body as Uint8Array<ArrayBuffer>]),
  });
  if (!res.ok) throw await failure(res, `upload of ${path}`);
  return toObject((await res.json()) as Metadata);
}

/** An object's metadata and download link, or null if there is no such object. */
export async function statObject(path: string, idToken: string): Promise<StoredObject | null> {
  const res = await fetch(objectEndpoint(path), { headers: { Authorization: `Firebase ${idToken}` }, cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw await failure(res, `lookup of ${path}`);
  return toObject((await res.json()) as Metadata);
}

/** The object's bytes. */
export async function downloadObject(path: string, idToken: string): Promise<Uint8Array> {
  const res = await fetch(`${objectEndpoint(path)}?alt=media`, {
    headers: { Authorization: `Firebase ${idToken}` },
    cache: "no-store",
  });
  if (!res.ok) throw await failure(res, `download of ${path}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Delete an object; a missing one is not an error. */
export async function deleteObject(path: string, idToken: string): Promise<void> {
  const res = await fetch(objectEndpoint(path), { method: "DELETE", headers: { Authorization: `Firebase ${idToken}` } });
  if (!res.ok && res.status !== 404) throw await failure(res, `delete of ${path}`);
}

/** The objects directly under a "folder" prefix (ending in "/"), by path. */
export async function listObjects(prefix: string, idToken: string): Promise<string[]> {
  const paths: string[] = [];
  let pageToken = "";
  do {
    const query = new URLSearchParams({ prefix, delimiter: "/", maxResults: "1000" });
    if (pageToken) query.set("pageToken", pageToken);
    const res = await fetch(`${API}/${storageBucket()}/o?${query}`, {
      headers: { Authorization: `Firebase ${idToken}` },
      cache: "no-store",
    });
    if (!res.ok) throw await failure(res, `listing of ${prefix}`);
    const page = (await res.json()) as { items?: { name: string }[]; nextPageToken?: string };
    paths.push(...(page.items ?? []).map((item) => item.name));
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);
  return paths;
}
