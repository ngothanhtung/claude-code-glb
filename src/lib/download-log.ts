/**
 * The download log: one Firestore "logs" document per download made through the app
 * (POST /api/assets), written by the server so it is recorded even if the tab closes.
 * Editors only (firestore.rules). The gallery thumbnail rendered afterwards in the browser
 * is added to the entry (see /api/assets/thumbnail?log=).
 */

import { randomUUID } from "node:crypto";
import { commit, listDocuments, queryLatest } from "./firestore-rest.ts";

const COLLECTION = "logs";
/** Entries returned by listDownloadLog. */
export const LOG_LIMIT = 200;

export type LogStatus = "saved" | "exists" | "failed";
export type ThumbStatus = "rendering" | "ready" | "failed";

export type DownloadLogEntry = {
  id: string;
  /** When the download finished (ISO). */
  at: string;
  url: string;
  status: LogStatus;
  fileName: string | null;
  /** Size · generator when saved, the reason otherwise. */
  detail: string | null;
  /** How long the download took on the server. */
  ms: number;
  /** Who downloaded (email). */
  by: string | null;
  thumb: ThumbStatus | null;
  /** The rendered gallery thumbnail (versioned link), once ready. */
  thumbnailUrl: string | null;
};

const text = (v: unknown) => (typeof v === "string" ? v : null);

function fromDoc(id: string, data: Record<string, unknown>): DownloadLogEntry {
  return {
    id,
    at: text(data.at) ?? "",
    url: text(data.url) ?? "",
    status: data.status === "saved" || data.status === "exists" ? data.status : "failed",
    fileName: text(data.fileName),
    detail: text(data.detail),
    ms: typeof data.ms === "number" ? data.ms : 0,
    by: text(data.by),
    thumb: data.thumb === "rendering" || data.thumb === "ready" || data.thumb === "failed" ? data.thumb : null,
    thumbnailUrl: text(data.thumbnailUrl),
  };
}

/** Record a download; returns the entry id (sortable by time). */
export async function addDownloadLog(
  entry: Omit<DownloadLogEntry, "id" | "at" | "thumbnailUrl">,
  idToken: string,
): Promise<string> {
  const id = `${Date.now()}-${randomUUID().slice(0, 8)}`;
  await commit(
    [{ set: { collection: COLLECTION, id, data: { kind: "download", at: new Date().toISOString(), ...entry, thumbnailUrl: null } } }],
    idToken,
  );
  return id;
}

/** The newest entries first. */
export async function listDownloadLog(idToken: string): Promise<DownloadLogEntry[]> {
  return (await queryLatest(COLLECTION, "at", LOG_LIMIT, idToken)).map(({ id, data }) => fromDoc(id, data));
}

/** Set how the entry's thumbnail went. */
export async function updateDownloadLogThumb(
  id: string,
  change: { thumb: ThumbStatus; thumbnailUrl?: string | null },
  idToken: string,
): Promise<void> {
  await commit([{ patch: { collection: COLLECTION, id, data: change } }], idToken);
}

/** Delete one entry. */
export async function deleteDownloadLog(id: string, idToken: string): Promise<void> {
  await commit([{ delete: { collection: COLLECTION, id } }], idToken);
}

/** Delete every entry → how many. */
export async function clearDownloadLog(idToken: string): Promise<number> {
  const docs = await listDocuments(COLLECTION, idToken);
  await commit(
    docs.map(({ id }) => ({ delete: { collection: COLLECTION, id } })),
    idToken,
  );
  return docs.length;
}
