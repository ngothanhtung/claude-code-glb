/**
 * Server-side GLB asset helpers shared by the Next.js API routes and the CLI
 * (`npm run glb:download`). Files live in Cloud Storage for Firebase (layout: asset-paths.ts),
 * indexed in Firestore ("models", see manifest-store.ts). Node built-ins only, and erasable
 * TypeScript syntax only, so the CLI can run this file directly with Node's type stripping.
 */

import { randomUUID } from "node:crypto";
import { createWriteStream, openAsBlob } from "node:fs";
import { open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseManifestEntry, readManifest, upsertManifestEntry, type ManifestEntry, type ManifestStore } from "./asset-manifest.ts";
import { assetId, storagePaths } from "./asset-paths.ts";
import { uploadObject } from "./firebase-storage.ts";
import { commit, getDocument } from "./firestore-rest.ts";

export const MAX_GLB_BYTES = 1024 * 1024 * 1024; // 1 GB safety cap
export const MAX_THUMBNAIL_BYTES = 5 * 1024 * 1024;

export type GlbInfo = {
  size: number;
  generator: string;
  extensions: string[];
  meshes: number;
  animations: number;
};

/** A library model as the browser sees it. */
export type GlbAsset = {
  name: string;
  size: number;
  modified: string;
  /** When it was added to the library. */
  added: string;
  generator?: string;
  /** Download link of the .glb. */
  url: string;
  /** Download link of the gallery thumbnail, or null until one has been rendered. */
  thumbnailUrl: string | null;
  thumbnailVersion: number | null;
};

export type AssetList = {
  /** In gallery order. */
  assets: GlbAsset[];
  /** Set when the library index couldn't be read. */
  manifestError: string | null;
};

export type DownloadResult = {
  fileName: string;
  /** Path of the model in the bucket. */
  path: string;
  skipped: boolean;
  /** Why nothing was saved: the name already exists, or the same name was already downloading. */
  reason?: "exists" | "in-progress";
  info: GlbInfo | null;
  /** Download link of the saved file (only when saved). */
  url?: string;
};

export type DownloadOptions = {
  name?: string | null;
  force?: boolean;
  /** The signed-in user's Firebase ID token (Storage + Firestore run as that user). */
  idToken: string;
  store: ManifestStore;
  onProgress?: (received: number, total: number) => void;
};

export const toGlbAsset = (entry: ManifestEntry): GlbAsset => ({
  name: entry.name,
  size: entry.size,
  modified: entry.modified,
  added: entry.added,
  generator: entry.generator,
  url: entry.url,
  thumbnailUrl: entry.thumbnail?.url ?? null,
  thumbnailVersion: entry.thumbnail?.version ?? null,
});

/** The library, in gallery order. */
export async function listGlbAssets(store: ManifestStore): Promise<AssetList> {
  try {
    const { items } = await readManifest(store);
    return { assets: items.map(toGlbAsset), manifestError: null };
  } catch (error) {
    return { assets: [], manifestError: (error as Error).message };
  }
}

export type AssetPage = AssetList & {
  /** The page returned (1-based): the one asked for, or the last page if that was past the end. */
  page: number;
  pageSize: number;
  /** Models in the whole library. */
  total: number;
};

/** Largest page the API serves: the biggest "per page" choice in the gallery. */
export const MAX_PAGE_SIZE = 96;

/** One page of the library, in gallery order — only those models are read from Firestore. */
export async function listGlbAssetsPage(store: ManifestStore, page: number, pageSize: number): Promise<AssetPage> {
  const size = Math.min(Math.max(1, Math.floor(pageSize)), MAX_PAGE_SIZE);
  let current = Math.max(1, Math.floor(page));
  try {
    let { items, total } = await store.readPage((current - 1) * size, size);
    const last = Math.max(1, Math.ceil(total / size));
    if (current > last) {
      // Past the end (models were deleted, or a stale link): serve the last page instead.
      current = last;
      ({ items, total } = await store.readPage((current - 1) * size, size));
    }
    return { assets: items.map(toGlbAsset), total, page: current, pageSize: size, manifestError: null };
  } catch (error) {
    return { assets: [], total: 0, page: 1, pageSize: size, manifestError: (error as Error).message };
  }
}

/** One library model by id (file name without .glb), or null. */
export async function getGlbAsset(id: string, idToken: string): Promise<GlbAsset | null> {
  const entry = parseManifestEntry(await getDocument("models", id, idToken));
  return entry && toGlbAsset(entry);
}

/** Restrict to a plain file name: no directories, no traversal, no odd characters. */
export function sanitizeFileName(raw: string): string {
  const base = path.basename(raw).replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^\.+/, "");
  const name = base || "model";
  return name.toLowerCase().endsWith(".glb") ? name : `${name}.glb`;
}

/**
 * Tripo files `tripo_model_<uuid>_<suffix>.glb` become `tripo_model_<first 8 of uuid>_<suffix>.glb`;
 * other URLs keep their (sanitized) file name.
 */
export function fileNameFor(url: URL, override?: string | null): string {
  if (override) return sanitizeFileName(override);
  const base = decodeURIComponent(path.basename(url.pathname));
  const tripo = base.match(/^tripo_model_([0-9a-f]{8})[0-9a-f-]*_(.+\.glb)$/i);
  return sanitizeFileName(tripo ? `tripo_model_${tripo[1]}_${tripo[2]}` : base);
}

/** Reads the GLB header + JSON chunk; throws if the file is not a complete glTF 2.0 binary. */
export async function inspectGlb(file: string): Promise<GlbInfo> {
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const header = Buffer.alloc(20);
    await handle.read(header, 0, 20, 0);
    if (size < 20 || header.toString("ascii", 0, 4) !== "glTF") {
      throw new Error("Not a GLB file (missing 'glTF' header) — the link may have expired or returned an error page");
    }
    const version = header.readUInt32LE(4);
    const declared = header.readUInt32LE(8);
    if (version !== 2) throw new Error(`Unsupported glTF version ${version}`);
    if (declared !== size) throw new Error(`Incomplete download: header says ${declared} bytes, got ${size}`);

    const jsonLength = header.readUInt32LE(12);
    if (header.toString("ascii", 16, 20) !== "JSON") throw new Error("First GLB chunk is not JSON");
    const json = Buffer.alloc(jsonLength);
    await handle.read(json, 0, jsonLength, 20);
    const gltf = JSON.parse(json.toString("utf8"));
    return {
      size,
      generator: gltf.asset?.generator ?? "unknown",
      extensions: gltf.extensionsUsed ?? [],
      meshes: gltf.meshes?.length ?? 0,
      animations: gltf.animations?.length ?? 0,
    };
  } finally {
    await handle.close();
  }
}

/** Downloads running in this process, by model name. */
const inFlight = new Map<string, Promise<DownloadResult>>();

/**
 * Download a .glb into the library. Duplicates are detected by file name (unless `force`):
 * - a model with that name is already listed → skipped;
 * - the same name is already being downloaded (another tab, a double submit) → waits, then skipped.
 */
export async function downloadGlb(rawUrl: string, opts: DownloadOptions): Promise<DownloadResult> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`Unsupported protocol ${url.protocol}`);
  }

  const fileName = fileNameFor(url, opts.name);
  const objectPath = storagePaths(fileName).model;

  const running = inFlight.get(fileName);
  if (running) {
    const first = await running;
    return { ...first, skipped: true, reason: "in-progress", info: null };
  }

  // Registered synchronously (before any await), so a second request can't slip past the check.
  const job = (async (): Promise<DownloadResult> => {
    if (!opts.force && (await isListed(fileName, opts.idToken))) {
      return { fileName, path: objectPath, skipped: true, reason: "exists", info: null };
    }
    return runDownload(url, fileName, opts);
  })();
  inFlight.set(fileName, job);
  try {
    return await job;
  } finally {
    inFlight.delete(fileName);
  }
}

const isListed = async (fileName: string, idToken: string) => (await getDocument("models", assetId(fileName), idToken)) !== null;

async function runDownload(url: URL, fileName: string, opts: DownloadOptions): Promise<DownloadResult> {
  const objectPath = storagePaths(fileName).model;
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) {
    const hint = res.status === 403 ? " — the signed link has probably expired" : "";
    throw new Error(`HTTP ${res.status} ${res.statusText}${hint}`);
  }
  const total = Number(res.headers.get("content-length") ?? 0);
  if (total > MAX_GLB_BYTES) throw new Error("File is larger than 1 GB");

  // Checked on local disk first: only a verified file is ever uploaded.
  const temp = path.join(tmpdir(), `studio3dr-${randomUUID()}.glb`);
  try {
    let received = 0;
    const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream);
    body.on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > MAX_GLB_BYTES) body.destroy(new Error("File is larger than 1 GB"));
      opts.onProgress?.(received, total);
    });
    await pipeline(body, createWriteStream(temp));
    const info = await inspectGlb(temp);

    // Another tab or the CLI may have added the same name meanwhile: keep that one.
    if (!opts.force && (await isListed(fileName, opts.idToken))) {
      return { fileName, path: objectPath, skipped: true, reason: "exists", info: null };
    }

    const object = await uploadObject(objectPath, await openAsBlob(temp), "model/gltf-binary", opts.idToken);
    await upsertManifestEntry(opts.store, {
      name: fileName,
      size: object.size,
      added: new Date().toISOString(),
      modified: object.updated,
      url: object.url,
      generator: info.generator,
      thumbnail: null, // a replaced model needs a new thumbnail
    });
    return { fileName, path: objectPath, skipped: false, info, url: object.url };
  } finally {
    await rm(temp, { force: true });
  }
}

/**
 * Store a rendered thumbnail for a listed model. The image is produced in the browser
 * (see thumbnail-renderer.ts); only WebP/PNG is accepted.
 */
export async function saveThumbnail(
  assetName: string,
  bytes: Uint8Array,
  idToken: string,
): Promise<{ url: string; version: number }> {
  if (sanitizeFileName(assetName) !== assetName) throw new Error("Invalid asset name");
  if (!(await isListed(assetName, idToken))) throw new Error(`Unknown asset ${assetName}`);
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_THUMBNAIL_BYTES) throw new Error("Thumbnail must be 1 byte–5 MB");

  const head = Buffer.from(bytes.subarray(0, 12));
  const isWebp = head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP";
  const isPng = head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!isWebp && !isPng) throw new Error("Thumbnail must be a WebP or PNG image");

  const object = await uploadObject(storagePaths(assetName).thumbnail, bytes, isWebp ? "image/webp" : "image/png", idToken);
  const thumbnail = { url: object.url, version: Date.now() };
  await commit([{ patch: { collection: "models", id: assetId(assetName), data: { thumbnail } } }], idToken);
  return thumbnail;
}
