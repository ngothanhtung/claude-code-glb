/**
 * Server-side GLB asset helpers shared by the Next.js API route and the CLI
 * (`npm run glb:download`). Node built-ins only, and erasable TypeScript syntax only,
 * so the CLI can run this file directly with Node's type stripping.
 */

import { createWriteStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const MAX_GLB_BYTES = 1024 * 1024 * 1024; // 1 GB safety cap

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
};

export type DownloadResult = {
  fileName: string;
  filePath: string;
  skipped: boolean;
  info: GlbInfo | null;
};

export type DownloadOptions = {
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
  const filePath = path.join(opts.outDir, fileName);
  const exists = await stat(filePath).then(
    () => true,
    () => false,
  );
  if (exists && !opts.force) return { fileName, filePath, skipped: true, info: null };

  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) {
    const hint = res.status === 403 ? " — the signed link has probably expired" : "";
    throw new Error(`HTTP ${res.status} ${res.statusText}${hint}`);
  }
  const total = Number(res.headers.get("content-length") ?? 0);
  if (total > MAX_GLB_BYTES) throw new Error("File is larger than 1 GB");

  await mkdir(opts.outDir, { recursive: true });
  const temp = `${filePath}.part`;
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
    await rename(temp, filePath);
    return { fileName, filePath, skipped: false, info };
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

export async function listGlbAssets(dir: string): Promise<GlbAsset[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const assets = await Promise.all(
    entries
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".glb"))
      .map(async (e) => {
        const s = await stat(path.join(dir, e.name));
        return { name: e.name, size: s.size, modified: s.mtime.toISOString() };
      }),
  );
  return assets.sort((a, b) => b.modified.localeCompare(a.modified));
}
