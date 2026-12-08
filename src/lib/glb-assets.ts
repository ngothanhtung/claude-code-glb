/**
 * Server-side GLB asset helpers shared by the Next.js API route and the CLI
 * (`npm run glb:download`). Node built-ins only, and erasable TypeScript syntax only,
 * so the CLI can run this file directly with Node's type stripping.
 */

import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { readManifest, syncManifest, upsertManifestEntry, writeManifest } from "./asset-manifest.ts";
import { ANIMATIONS_FOLDER, assetId, MODELS_PATH, THUMBNAIL_FILE } from "./asset-paths.ts";

/** public/assets/models — the model library (layout: see asset-paths.ts). */
export const MODELS_DIR = path.join(process.cwd(), "public", ...MODELS_PATH.split("/"));

/** A model's folder and the files in it. `name` is the .glb file name. */
export function modelPaths(modelsDir: string, name: string) {
  const folder = path.join(modelsDir, assetId(name));
  return {
    folder,
    model: path.join(folder, name),
    thumbnail: path.join(folder, THUMBNAIL_FILE),
    animations: path.join(folder, ANIMATIONS_FOLDER),
  };
}

export const MAX_GLB_BYTES = 1024 * 1024 * 1024; // 1 GB safety cap
export const MAX_THUMBNAIL_BYTES = 5 * 1024 * 1024;

export type GlbInfo = {
  size: number;
  generator: string;
  extensions: string[];
  meshes: number;
  animations: number;
};

export type GlbAsset = {
  name: string;
  size: number;
  modified: string;
  /** When it was added to the library (from data.json). */
  added: string;
  generator?: string;
  /** mtime (ms) of an up-to-date thumbnail, or null if missing / older than the model. */
  thumbnailVersion: number | null;
};

export type AssetList = {
  /** In data.json order. */
  assets: GlbAsset[];
  /** Set when data.json couldn't be read; the list then falls back to newest first. */
  manifestError: string | null;
};

export type DownloadResult = {
  fileName: string;
  filePath: string;
  skipped: boolean;
  /** Why nothing was saved: the name already exists, or the same name was already downloading. */
  reason?: "exists" | "in-progress";
  info: GlbInfo | null;
};

export type DownloadOptions = {
  /** The library folder (public/assets/models); the file goes into its own `<id>/` folder there. */
  outDir: string;
  name?: string | null;
  force?: boolean;
  onProgress?: (received: number, total: number) => void;
};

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

/** Downloads running in this process, by target file path. */
const inFlight = new Map<string, Promise<DownloadResult>>();

/**
 * Download a .glb into `opts.outDir`. Duplicates are detected by file name (unless `force`):
 * - a file with that name already exists → skipped;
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
  const filePath = modelPaths(opts.outDir, fileName).model;

  const running = inFlight.get(filePath);
  if (running) {
    const first = await running;
    return { ...first, skipped: true, reason: "in-progress", info: null };
  }

  // Registered synchronously (before any await), so a second request can't slip past the check.
  const job = (async (): Promise<DownloadResult> => {
    if (!opts.force && (await fileExists(filePath))) {
      return { fileName, filePath, skipped: true, reason: "exists", info: null };
    }
    return runDownload(url, fileName, opts);
  })();
  inFlight.set(filePath, job);
  try {
    return await job;
  } finally {
    inFlight.delete(filePath);
  }
}

async function runDownload(url: URL, fileName: string, opts: DownloadOptions): Promise<DownloadResult> {
  const { folder, model: filePath } = modelPaths(opts.outDir, fileName);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) {
    const hint = res.status === 403 ? " — the signed link has probably expired" : "";
    throw new Error(`HTTP ${res.status} ${res.statusText}${hint}`);
  }
  const total = Number(res.headers.get("content-length") ?? 0);
  if (total > MAX_GLB_BYTES) throw new Error("File is larger than 1 GB");

  await mkdir(folder, { recursive: true });
  // Unique temp name: two processes (dev server + CLI) never write into the same file.
  const temp = `${filePath}.${randomUUID().slice(0, 8)}.part`;
  try {
    let received = 0;
    const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream);
    body.on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > MAX_GLB_BYTES) body.destroy(new Error("File is larger than 1 GB"));
      opts.onProgress?.(received, total);
    });
    await pipeline(body, createWriteStream(temp));

    // Only a verified file ever gets the real name; failures leave nothing behind.
    const info = await inspectGlb(temp);

    // Another process may have saved the same name meanwhile: keep that one.
    if (!opts.force && (await fileExists(filePath))) {
      await rm(temp, { force: true });
      return { fileName, filePath, skipped: true, reason: "exists", info: null };
    }

    await rename(temp, filePath);
    await upsertManifestEntry(opts.outDir, {
      name: fileName,
      size: info.size,
      added: new Date().toISOString(),
      generator: info.generator,
    }).catch(() => {
      // A broken data.json must not fail the download; the next listing reports it.
    });
    return { fileName, filePath, skipped: false, info };
  } catch (error) {
    await rm(temp, { force: true });
    await rmdir(folder).catch(() => {}); // only if the failed download left it empty
    throw error;
  }
}

const fileExists = (file: string) =>
  stat(file).then(
    (s) => s.isFile(),
    () => false,
  );

/**
 * List the models in `dir` (folders `<id>/` holding `<id>.glb`), ordered by data.json. With
 * `persist`, the manifest is rewritten when it is out of sync with the folder (new or deleted models).
 */
export async function listGlbAssets(dir: string, { persist = false } = {}): Promise<AssetList> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const found = await Promise.all(
    entries
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map(async (e) => {
        const name = `${e.name}.glb`;
        const paths = modelPaths(dir, name);
        const s = await stat(paths.model).catch(() => null);
        if (!s?.isFile()) return null; // a folder without its model (half-deleted, or something else)
        const thumb = await stat(paths.thumbnail).catch(() => null);
        // A thumbnail older than its model (re-downloaded with --force) is treated as missing.
        const thumbnailVersion = thumb && thumb.mtimeMs >= s.mtimeMs ? Math.round(thumb.mtimeMs) : null;
        return { name, size: s.size, mtime: s.mtime, thumbnailVersion };
      }),
  );
  const files = found.filter((f) => f !== null);

  let manifestError: string | null = null;
  let manifest = await readManifest(dir).catch((error: Error) => {
    manifestError = error.message;
    return null;
  });

  if (manifest) {
    const synced = syncManifest(manifest, files);
    manifest = synced.manifest;
    if (synced.changed && persist) await writeManifest(dir, manifest).catch(() => {});
  } else {
    // Unreadable manifest: newest first, and leave the file alone so the user can fix it.
    manifest = syncManifest({ version: 1, items: [] }, files).manifest;
  }

  const byName = new Map(files.map((f) => [f.name, f]));
  const assets = manifest.items.map((entry): GlbAsset => {
    const file = byName.get(entry.name)!;
    return {
      name: entry.name,
      size: file.size,
      modified: file.mtime.toISOString(),
      added: entry.added,
      generator: entry.generator,
      thumbnailVersion: file.thumbnailVersion,
    };
  });
  return { assets, manifestError };
}

/**
 * Store a rendered thumbnail for an existing model. The image is produced in the browser
 * (see thumbnail-renderer.ts); only WebP/PNG for a .glb that actually exists is accepted.
 */
export async function saveThumbnail(dir: string, assetName: string, bytes: Uint8Array): Promise<number> {
  if (sanitizeFileName(assetName) !== assetName) throw new Error("Invalid asset name");
  const paths = modelPaths(dir, assetName);
  const model = await stat(paths.model).catch(() => null);
  if (!model?.isFile()) throw new Error(`Unknown asset ${assetName}`);
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_THUMBNAIL_BYTES) throw new Error("Thumbnail must be 1 byte–5 MB");

  const head = Buffer.from(bytes.subarray(0, 12));
  const isWebp = head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP";
  const isPng = head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!isWebp && !isPng) throw new Error("Thumbnail must be a WebP or PNG image");

  const target = paths.thumbnail;
  const temp = `${target}.part`;
  await writeFile(temp, bytes);
  await rename(temp, target);
  return Math.round((await stat(target)).mtimeMs);
}
