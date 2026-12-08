/**
 * Server side of the per-character motion library: animation-only .glb files (Tripo exports of
 * the rigged model with an animation applied — a skeleton plus a clip, no mesh), stored in the
 * model's own folder:
 *
 *   public/assets/models/<character id>/animations/<name>.glb
 *
 * A character id is the asset id of a model (its file name without .glb).
 * A character without an animations folder has no animations.
 */

import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { copyFile, mkdir, open, readdir, readFile, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { animationsUrl, assetNameFromId, modelFolderLabel } from "./asset-paths";
import { TRASH_DIR } from "./asset-trash";
import { inspectGlb, MODELS_DIR, modelPaths } from "./glb-assets";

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

/** A character id must name an existing model in the library (and nothing else). */
async function characterDir(modelId: string): Promise<string> {
  if (!/^[A-Za-z0-9._-]+$/.test(modelId) || modelId.startsWith(".")) throw new Error("Invalid model id");
  const paths = modelPaths(MODELS_DIR, assetNameFromId(modelId));
  const model = await stat(paths.model).catch(() => null);
  if (!model?.isFile()) throw new Error(`No model "${modelId}" in ${modelFolderLabel(modelId)}`);
  return paths.animations;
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
  return listDir(await characterDir(modelId), animationsUrl(modelId));
}

/** Every character that has animations, with their names (for "Copy from…"). */
export async function listAllAnimations(): Promise<{ model: string; names: string[] }[]> {
  const entries = await readdir(MODELS_DIR, { withFileTypes: true }).catch(() => []);
  const characters = await Promise.all(
    entries
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map(async (e) => {
        const files = await listAnimations(e.name).catch(() => null); // not a model folder, or deleted meanwhile
        return files && files.length > 0 ? { model: e.name, names: files.map((f) => f.name) } : null;
      }),
  );
  return characters.filter((c) => c !== null).sort((a, b) => a.model.localeCompare(b.model));
}

/**
 * Copy one character's animations to another (any rig with Tripo bone names can play them,
 * see retargetMotion). Names the target already has are kept, not overwritten.
 */
export async function copyAnimations(from: string, to: string): Promise<{ copied: string[]; skipped: string[] }> {
  if (from === to) throw new Error("Pick another character to copy from");
  const [source, target] = await Promise.all([characterDir(from), characterDir(to)]);
  const files = await listDir(source, "");
  await mkdir(target, { recursive: true });
  const copied: string[] = [];
  const skipped: string[] = [];
  for (const { name } of files) {
    try {
      // COPYFILE_EXCL: fail instead of replacing an animation the character already has.
      await copyFile(path.join(source, `${name}.glb`), path.join(target, `${name}.glb`), 1);
      copied.push(name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      skipped.push(name);
    }
  }
  return { copied, skipped };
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

/**
 * Store an animation made in the viewer (recorded bone-chain motion: a few nodes + one clip,
 * exported by GLTFExporter) as <model folder>/animations/<name>.glb.
 */
export async function saveAnimationFile(opts: {
  modelId: string;
  name: string;
  data: Uint8Array;
  replace?: boolean;
}): Promise<{ name: string; replaced: boolean }> {
  const name = normalizeAnimationName(opts.name);
  if (!name) throw new Error("Enter a name for the animation (letters, digits, _)");
  if (opts.data.byteLength > MAX_ANIMATION_BYTES) throw new Error("File is larger than 100 MB");
  if (opts.data.byteLength < 20 || Buffer.from(opts.data.buffer, opts.data.byteOffset, 4).toString("latin1") !== "glTF") {
    throw new Error("Not a glTF binary");
  }
  const dir = await characterDir(opts.modelId);
  const filePath = path.join(dir, `${name}.glb`);
  const existed = await stat(filePath).then(
    () => true,
    () => false,
  );
  if (existed && !opts.replace) throw new AnimationExistsError(name);

  await mkdir(dir, { recursive: true });
  const temp = `${filePath}.${randomUUID().slice(0, 8)}.part`;
  try {
    await writeFile(temp, opts.data);
    if ((await inspectGlb(temp)).animations === 0) throw new Error("The file has no animation");
    await rename(temp, filePath);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  return { name, replaced: existed };
}

/**
 * Remove one animation from a character, reversibly: the file moves to
 * `.trash/anim-<time>-<model>-<name>/` (with a note of where it came from) → restoreAnimation.
 */
export async function trashAnimation(modelId: string, rawName: string): Promise<{ trashId: string; name: string }> {
  const name = normalizeAnimationName(rawName);
  if (!name || name !== rawName) throw new Error("Invalid animation name");
  const file = path.join(await characterDir(modelId), `${name}.glb`);
  if (!(await stat(file).catch(() => null))?.isFile()) throw new Error(`This character has no animation "${name}"`);

  const trashId = `anim-${Date.now()}-${modelId}-${name}`;
  const dir = path.join(TRASH_DIR, trashId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "meta.json"), `${JSON.stringify({ model: modelId, name, deletedAt: new Date().toISOString() }, null, 2)}\n`);
  await rename(file, path.join(dir, `${name}.glb`));
  await rmdir(path.dirname(file)).catch(() => {}); // the animations folder, once empty
  return { trashId, name };
}

/** Put a removed animation back. Fails if the character has one of that name again. */
export async function restoreAnimation(trashId: string): Promise<{ model: string; name: string }> {
  if (!/^anim-\d+-[A-Za-z0-9._-]+$/.test(trashId)) throw new Error("Invalid trash id");
  const dir = path.join(TRASH_DIR, trashId);
  const meta = JSON.parse(await readFile(path.join(dir, "meta.json"), "utf8").catch(() => "null")) as { model: string; name: string } | null;
  if (!meta) throw new Error("Nothing to restore (already restored or emptied)");
  const target = path.join(await characterDir(meta.model), `${meta.name}.glb`);
  if (await stat(target).catch(() => null)) throw new AnimationExistsError(meta.name);
  await mkdir(path.dirname(target), { recursive: true });
  await rename(path.join(dir, `${meta.name}.glb`), target);
  await rm(dir, { recursive: true, force: true });
  return meta;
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
