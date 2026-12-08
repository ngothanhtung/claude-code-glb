/**
 * Server side of the per-character motion library: animation-only .glb files (Tripo exports of
 * the rigged model with an animation applied — a skeleton plus a clip, no mesh), stored as
 *
 *   public/animations/<character id>/<name>.glb
 *
 * A character id is the asset id of a model in public/assets (its file name without .glb).
 * A character without a folder has no animations.
 */

import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { assetNameFromId } from "./asset-paths";
import { inspectGlb } from "./glb-assets";

export const ANIMATIONS_DIR = path.join(process.cwd(), "public", "animations");
const ASSETS_DIR = path.join(process.cwd(), "public", "assets");

/** Animation clips are small; anything bigger is almost certainly a full model. */
const MAX_ANIMATION_BYTES = 100 * 1024 * 1024;

export type AnimationFile = {
  /** Motion name: the file name without .glb. */
  name: string;
  /** Public URL, versioned by modification time so a replaced file is never served stale. */
  url: string;
};

/** "Fold arms" → "fold_arms". Null if nothing usable is left. */
export function normalizeAnimationName(raw: string): string | null {
  const name = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return name || null;
}

/** A character id must name an existing model in public/assets (and nothing else). */
async function characterDir(modelId: string): Promise<string> {
  if (!/^[A-Za-z0-9._-]+$/.test(modelId) || modelId.startsWith(".")) throw new Error("Invalid model id");
  const model = await stat(path.join(ASSETS_DIR, assetNameFromId(modelId))).catch(() => null);
  if (!model?.isFile()) throw new Error(`No model "${modelId}" in public/assets`);
  return path.join(ANIMATIONS_DIR, modelId);
}

async function listDir(dir: string, urlBase: string): Promise<AnimationFile[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const files = await Promise.all(
    entries
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".glb"))
      .map(async (e) => {
        const { mtimeMs } = await stat(path.join(dir, e.name));
        return {
          name: e.name.replace(/\.glb$/i, ""),
          url: `${urlBase}/${encodeURIComponent(e.name)}?v=${Math.round(mtimeMs)}`,
        };
      }),
  );
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

/** The animations added to one character, by name. */
export async function listAnimations(modelId: string): Promise<AnimationFile[]> {
  return listDir(await characterDir(modelId), `/animations/${encodeURIComponent(modelId)}`);
}

export class AnimationExistsError extends Error {
  constructor(name: string) {
    super(`This character already has an animation named "${name}"`);
  }
}

const inFlight = new Set<string>();

/**
 * Download a Tripo retarget export into the character's folder as `<name>.glb`.
 * The file must be a glTF binary with at least one animation and a Tripo skeleton (a "Hip" bone).
 */
export async function saveAnimationFromUrl(opts: {
  url: string;
  name: string;
  modelId: string;
  replace?: boolean;
}): Promise<{ name: string; replaced: boolean; clips: number }> {
  let url: URL;
  try {
    url = new URL(opts.url.trim());
  } catch {
    throw new Error("Invalid URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`Unsupported protocol ${url.protocol}`);

  const name = normalizeAnimationName(opts.name);
  if (!name) throw new Error("Enter a name for the animation (letters, digits, _)");

  const dir = await characterDir(opts.modelId);
  const filePath = path.join(dir, `${name}.glb`);
  if (inFlight.has(filePath)) throw new Error(`"${name}" is already being downloaded`);
  inFlight.add(filePath);

  try {
    const existed = await stat(filePath).then(
      () => true,
      () => false,
    );
    if (existed && !opts.replace) throw new AnimationExistsError(name);

    const res = await fetch(url, { redirect: "follow" });
    if (!res.ok || !res.body) {
      const hint = res.status === 403 ? " — the signed link has probably expired" : "";
      throw new Error(`HTTP ${res.status} ${res.statusText}${hint}`);
    }
    if (Number(res.headers.get("content-length") ?? 0) > MAX_ANIMATION_BYTES) {
      throw new Error("File is larger than 100 MB — expected an animation-only export");
    }

    await mkdir(dir, { recursive: true });
    const temp = `${filePath}.${randomUUID().slice(0, 8)}.part`;
    try {
      let received = 0;
      const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream);
      body.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (received > MAX_ANIMATION_BYTES) body.destroy(new Error("File is larger than 100 MB"));
      });
      await pipeline(body, createWriteStream(temp));

      const info = await inspectGlb(temp);
      if (info.animations === 0) {
        throw new Error("This file has no animation — use the GLB exported with an animation applied");
      }
      if (!(await hasTripoSkeleton(temp))) {
        throw new Error("No Tripo skeleton (Hip bone) in this file — it can't be mapped onto the model");
      }
      await rename(temp, filePath);
      return { name, replaced: existed, clips: info.animations };
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  } finally {
    inFlight.delete(filePath);
  }
}

/** Whether the GLB's skin joints include the Hip bone every Tripo rig has. */
async function hasTripoSkeleton(file: string): Promise<boolean> {
  const handle = await open(file, "r");
  try {
    const header = Buffer.alloc(20);
    await handle.read(header, 0, 20, 0);
    const json = Buffer.alloc(header.readUInt32LE(12));
    await handle.read(json, 0, json.length, 20);
    const gltf = JSON.parse(json.toString("utf8")) as {
      nodes?: { name?: string }[];
      skins?: { joints: number[] }[];
    };
    return (gltf.skins ?? []).some((skin) => skin.joints.some((j) => gltf.nodes?.[j]?.name === "Hip"));
  } finally {
    await handle.close();
  }
}
