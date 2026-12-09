/**
 * Server side of the per-character motion library: animation-only .glb files (Tripo exports of
 * the rigged model with an animation applied — a skeleton plus a clip, no mesh), stored in
 * Storage next to the model and indexed in Firestore:
 *
 *   Storage    assets/models/<character id>/animations/<name>.glb
 *   Firestore  models/<character id>/animations/<name>  { model, name, path, url, size, added, modified }
 *
 * A character id is the asset id of a model (its file name without .glb).
 */

import { randomUUID } from "node:crypto";
import { createWriteStream, openAsBlob } from "node:fs";
import { open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { assetNameFromId, modelAnimationsCollection, storagePaths } from "./asset-paths.ts";
import { TRASH } from "./asset-trash.ts";
import { downloadObject, uploadObject } from "./firebase-storage.ts";
import { commit, getDocument, listDocuments, queryCollectionGroup } from "./firestore-rest.ts";
import { inspectGlb } from "./glb-assets.ts";

/** Animation clips are small; anything bigger is almost certainly a full model. */
const MAX_ANIMATION_BYTES = 100 * 1024 * 1024;
const collectionOf = (modelId: string) => modelAnimationsCollection(modelId);

export type AnimationFile = {
  /** Motion name: the file name without .glb. */
  name: string;
  /** Download link in Storage. */
  url: string;
};

type AnimationDoc = { model: string; name: string; path: string; url: string; size: number; added: string; modified: string };

/** Guards concurrent downloads of the same animation. */
const flightKey = (modelId: string, name: string) => `${modelId}~${name}`;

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

/** A character id must name a model in the library (and nothing else). */
async function assertCharacter(modelId: string, idToken: string): Promise<void> {
  if (!/^[A-Za-z0-9._-]+$/.test(modelId) || modelId.startsWith(".")) throw new Error("Invalid model id");
  if (!(await getDocument("models", modelId, idToken))) throw new Error(`No model "${modelId}" in the library`);
}

const toFile = (doc: Record<string, unknown>): AnimationFile | null =>
  typeof doc.name === "string" && typeof doc.url === "string" ? { name: doc.name, url: doc.url } : null;

/** The animations added to one character, by name. */
export async function listAnimations(modelId: string, idToken: string): Promise<AnimationFile[]> {
  await assertCharacter(modelId, idToken);
  const docs = await listDocuments(collectionOf(modelId), idToken);
  return docs
    .map((d) => toFile(d.data))
    .filter((f) => f !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Every character in the library that has animations, with their names. (A trashed model
 * keeps its animations, ready for a restore, but isn't listed.)
 */
export async function listAllAnimations(idToken: string): Promise<{ model: string; names: string[] }[]> {
  const [animations, models] = await Promise.all([
    queryCollectionGroup("animations", idToken),
    listDocuments("models", idToken),
  ]);
  const live = new Set(models.map((d) => d.id));
  const byModel = new Map<string, string[]>();
  for (const { path, data } of animations) {
    const model = /^models\/([^/]+)\/animations\/[^/]+$/.exec(path)?.[1];
    if (!model || !live.has(model) || typeof data.name !== "string") continue;
    byModel.set(model, [...(byModel.get(model) ?? []), data.name]);
  }
  return [...byModel]
    .map(([model, names]) => ({ model, names: names.sort() }))
    .sort((a, b) => a.model.localeCompare(b.model));
}

/** Upload a checked .glb (on local disk) as the character's `<name>` animation and index it. */
async function storeAnimation(modelId: string, name: string, file: string, idToken: string): Promise<void> {
  const objectPath = storagePaths(assetNameFromId(modelId)).animation(name);
  const object = await uploadObject(objectPath, await openAsBlob(file), "model/gltf-binary", idToken);
  const now = new Date().toISOString();
  const previous = await getDocument(collectionOf(modelId), name, idToken);
  const doc: AnimationDoc = {
    model: modelId,
    name,
    path: objectPath,
    url: object.url,
    size: object.size,
    added: typeof previous?.added === "string" ? previous.added : now,
    modified: object.updated,
  };
  await commit([{ set: { collection: collectionOf(modelId), id: name, data: doc } }], idToken);
}

const hasAnimation = async (modelId: string, name: string, idToken: string) =>
  (await getDocument(collectionOf(modelId), name, idToken)) !== null;

/**
 * Copy one character's animations to another (any rig with Tripo bone names can play them,
 * see retargetMotion). Names the target already has are kept, not overwritten.
 */
export async function copyAnimations(
  from: string,
  to: string,
  idToken: string,
): Promise<{ copied: string[]; skipped: string[] }> {
  if (from === to) throw new Error("Pick another character to copy from");
  const files = await listAnimations(from, idToken);
  await assertCharacter(to, idToken);
  const copied: string[] = [];
  const skipped: string[] = [];
  for (const { name } of files) {
    if (await hasAnimation(to, name, idToken)) {
      skipped.push(name);
      continue;
    }
    const bytes = await downloadObject(storagePaths(assetNameFromId(from)).animation(name), idToken);
    await withTempFile(bytes, (file) => storeAnimation(to, name, file, idToken));
    copied.push(name);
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
 * Download a Tripo retarget export as the character's `<name>` animation.
 * The file must be a glTF binary with at least one animation and a Tripo skeleton (a "Hip" bone).
 */
export async function saveAnimationFromUrl(opts: {
  url: string;
  name: string;
  modelId: string;
  replace?: boolean;
  idToken: string;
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
  await assertCharacter(opts.modelId, opts.idToken);

  const key = flightKey(opts.modelId, name);
  if (inFlight.has(key)) throw new Error(`"${name}" is already being downloaded`);
  inFlight.add(key);

  const temp = path.join(tmpdir(), `studio3dr-anim-${randomUUID()}.glb`);
  try {
    const existed = await hasAnimation(opts.modelId, name, opts.idToken);
    if (existed && !opts.replace) throw new AnimationExistsError(name);

    const res = await fetch(url, { redirect: "follow" });
    if (!res.ok || !res.body) {
      const hint = res.status === 403 ? " — the signed link has probably expired" : "";
      throw new Error(`HTTP ${res.status} ${res.statusText}${hint}`);
    }
    if (Number(res.headers.get("content-length") ?? 0) > MAX_ANIMATION_BYTES) {
      throw new Error("File is larger than 100 MB — expected an animation-only export");
    }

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
    await storeAnimation(opts.modelId, name, temp, opts.idToken);
    return { name, replaced: existed, clips: info.animations };
  } finally {
    await rm(temp, { force: true });
    inFlight.delete(key);
  }
}

/** Run `fn` with `bytes` written to a temporary file (removed afterwards). */
async function withTempFile<T>(bytes: Uint8Array, fn: (file: string) => Promise<T>): Promise<T> {
  const temp = path.join(tmpdir(), `studio3dr-anim-${randomUUID()}.glb`);
  try {
    await writeFile(temp, bytes);
    return await fn(temp);
  } finally {
    await rm(temp, { force: true });
  }
}

/**
 * Store an animation made in the viewer (recorded bone-chain motion: a few nodes + one clip,
 * exported by GLTFExporter) as the character's `<name>` animation.
 */
export async function saveAnimationFile(opts: {
  modelId: string;
  name: string;
  data: Uint8Array;
  replace?: boolean;
  idToken: string;
}): Promise<{ name: string; replaced: boolean }> {
  const name = normalizeAnimationName(opts.name);
  if (!name) throw new Error("Enter a name for the animation (letters, digits, _)");
  if (opts.data.byteLength > MAX_ANIMATION_BYTES) throw new Error("File is larger than 100 MB");
  if (opts.data.byteLength < 20 || Buffer.from(opts.data.buffer, opts.data.byteOffset, 4).toString("latin1") !== "glTF") {
    throw new Error("Not a glTF binary");
  }
  await assertCharacter(opts.modelId, opts.idToken);
  const existed = await hasAnimation(opts.modelId, name, opts.idToken);
  if (existed && !opts.replace) throw new AnimationExistsError(name);

  await withTempFile(opts.data, async (file) => {
    if ((await inspectGlb(file)).animations === 0) throw new Error("The file has no animation");
    await storeAnimation(opts.modelId, name, file, opts.idToken);
  });
  return { name, replaced: existed };
}

/**
 * Remove one animation from a character, reversibly: its record moves to the trash
 * (the file stays in Storage) → restoreAnimation.
 */
export async function trashAnimation(
  modelId: string,
  rawName: string,
  idToken: string,
): Promise<{ trashId: string; name: string }> {
  const name = normalizeAnimationName(rawName);
  if (!name || name !== rawName) throw new Error("Invalid animation name");
  if (!/^[A-Za-z0-9._-]+$/.test(modelId)) throw new Error("Invalid model id");
  const entry = await getDocument(collectionOf(modelId), name, idToken);
  if (!entry) throw new Error(`This character has no animation "${name}"`);

  const trashId = `anim-${Date.now()}-${modelId}-${name}`;
  await commit(
    [
      { set: { collection: TRASH, id: trashId, data: { kind: "animation", entry, deletedAt: new Date().toISOString() } } },
      { delete: { collection: collectionOf(modelId), id: name } },
    ],
    idToken,
  );
  return { trashId, name };
}

/** Put a removed animation back. Fails if the character has one of that name again. */
export async function restoreAnimation(trashId: string, idToken: string): Promise<{ model: string; name: string }> {
  if (!/^anim-\d+-[A-Za-z0-9._-]+$/.test(trashId)) throw new Error("Invalid trash id");
  const doc = await getDocument(TRASH, trashId, idToken);
  const entry = doc?.kind === "animation" ? (doc.entry as Partial<AnimationDoc> | undefined) : undefined;
  if (
    !entry ||
    typeof entry.model !== "string" ||
    typeof entry.name !== "string" ||
    !/^[A-Za-z0-9._-]+$/.test(entry.model) ||
    normalizeAnimationName(entry.name) !== entry.name
  ) {
    throw new Error("Nothing to restore (already restored or emptied)");
  }
  if (await hasAnimation(entry.model, entry.name, idToken)) throw new AnimationExistsError(entry.name);
  await commit(
    [
      { set: { collection: collectionOf(entry.model), id: entry.name, data: entry } },
      { delete: { collection: TRASH, id: trashId } },
    ],
    idToken,
  );
  return { model: entry.model, name: entry.name };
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
