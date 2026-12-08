"use client";

import { useEffect, useState } from "react";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { findRig } from "./tripo-rig";

/**
 * A character's motion library: animation-only .glb files — Tripo exports of the rigged model
 * with an animation applied (skeleton + one clip, no mesh), or motions recorded in the viewer
 * for its bone chains — in assets/models/<character id>/animations/<name>.glb in Storage (see
 * src/lib/animation-library.ts). Clips are mapped onto the model by bone name. A model without
 * any has no animation list.
 */

export const LIBRARY_PREFIX = "library:";

type BoneRest = {
  name: string;
  /** Parent bone, or null for a top bone (its parent is a plain node, or the root). */
  parent: string | null;
  /** Rest transform relative to the parent. */
  local: { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 };
  /** Rest transform in the rig's root space (the glTF scene). */
  world: { p: THREE.Vector3; q: THREE.Quaternion };
};

/** A rig's rest pose, captured before anything plays. */
export type RigRest = {
  /** Every bone, parents before children. */
  order: BoneRest[];
  bones: Map<string, BoneRest>;
  /** Root-space matrix of the (non-bone) parent of each top bone. */
  base: Map<string, THREE.Matrix4>;
  /** Horizontal direction the character faces, in root space. */
  forward: THREE.Vector3;
  /** Thigh → knee → ankle, in root-space units (to scale hip motion between body sizes). */
  legLength: number;
  /** Rest height of the ankles: the hip height is measured from here. */
  ankleHeight: number;
};

export type LibraryMotion = {
  /** The name given when adding it ("walk", "fold_arms"). */
  id: string;
  /** Its file's name in the character's animations folder (without .glb). */
  file: string;
  label: string;
  /** File URL incl. its version — part of the mixer clip name, so a replaced file gets a fresh action. */
  version: string;
  clip: THREE.AnimationClip;
  /** The rig the clip was made for (the file's scene) and its rest pose. */
  source: THREE.Object3D;
  /**
   * Null for a layer: a clip made in the viewer for the model's own extra bones (recorded
   * bone chains — a skirt flap, hair). It plays as is, by bone name, on top of the body motion.
   */
  rest: RigRest | null;
};

/** Whether a motion is a layer (see LibraryMotion.rest). */
export const isLayer = (motion: LibraryMotion) => motion.rest === null;

/** What the viewer selects (`library:walk`); the scene resolves it to the current clip. */
export const libraryKey = (id: string) => `${LIBRARY_PREFIX}${id}`;

const UP = new THREE.Vector3(0, 1, 0);

export function captureRigRest(root: THREE.Object3D): RigRest | null {
  const rig = findRig(root);
  if (!rig) return null;

  root.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  const m = new THREE.Matrix4();
  const order: BoneRest[] = [];
  const bones = new Map<string, BoneRest>();
  const base = new Map<string, THREE.Matrix4>();

  root.traverse((obj) => {
    if (rig.get(obj.name) !== obj) return; // not a bone (or a duplicate name)
    const parentIsBone = obj.parent !== null && rig.get(obj.parent.name) === obj.parent;
    const world = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
    m.multiplyMatrices(rootInverse, obj.matrixWorld).decompose(world.p, world.q, new THREE.Vector3());
    const bone: BoneRest = {
      name: obj.name,
      parent: parentIsBone ? obj.parent!.name : null,
      local: { p: obj.position.clone(), q: obj.quaternion.clone(), s: obj.scale.clone() },
      world,
    };
    if (!parentIsBone) {
      base.set(obj.name, obj.parent ? new THREE.Matrix4().multiplyMatrices(rootInverse, obj.parent.matrixWorld) : new THREE.Matrix4());
    }
    order.push(bone);
    bones.set(obj.name, bone);
  });

  const at = (name: string) => bones.get(name)?.world.p;
  const leg = (side: "L" | "R") => {
    const [thigh, calf, foot] = [at(`${side}_Thigh`)!, at(`${side}_Calf`)!, at(`${side}_Foot`)];
    return thigh.distanceTo(calf) + (foot ? calf.distanceTo(foot) : thigh.distanceTo(calf));
  };
  // Facing: the character's left (left thigh − right thigh) crossed with up.
  const left = at("L_Thigh")!.clone().sub(at("R_Thigh")!);
  const forward = left.cross(UP).setY(0);
  if (forward.lengthSq() < 1e-12) forward.set(0, 0, 1);
  const ankles = ["L_Foot", "R_Foot"].map((n) => at(n)?.y).filter((y): y is number => y !== undefined);

  return {
    order,
    bones,
    base,
    forward: forward.normalize(),
    legLength: (leg("L") + leg("R")) / 2 || 1,
    ankleHeight: ankles.length ? Math.min(...ankles) : at("Hip")!.y - (leg("L") + leg("R")) / 2,
  };
}

/* ---------- loading ---------- */

type FileEntry = { name: string; url: string };
type LoadedFile = { gltf: GLTF; rest: RigRest | null };

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
/** Parsed files by versioned URL — shared across models and kept for the session. */
const files = new Map<string, Promise<LoadedFile | null>>();

function loadFile(url: string): Promise<LoadedFile | null> {
  let pending = files.get(url);
  if (!pending) {
    pending = loader.loadAsync(url).then(
      (gltf) => ({ gltf, rest: captureRigRest(gltf.scene) }),
      (error) => {
        console.warn("Skipping motion file:", url, error);
        files.delete(url); // retry next time
        return null;
      },
    );
    files.set(url, pending);
  }
  return pending;
}

/** The animations added to a character. */
export async function fetchMotionLibrary(modelId: string): Promise<LibraryMotion[]> {
  const res = await fetch(`/api/animations?model=${encodeURIComponent(modelId)}`);
  if (!res.ok) throw new Error(`GET /api/animations → ${res.status}`);
  const { files: entries } = (await res.json()) as { files: FileEntry[] };
  const loaded = await Promise.all(entries.map(async (entry) => ({ entry, file: await loadFile(entry.url) })));

  const motions: LibraryMotion[] = [];
  const seen = new Set<string>();
  for (const { entry, file } of loaded) {
    if (!file) continue; // unreadable
    file.gltf.animations.forEach((clip, i) => {
      // Named by the user when added ("walk"); extra clips in the same file get a suffix.
      const id = slug(i === 0 ? entry.name : `${entry.name}_${clip.name}`);
      if (!id || seen.has(id)) return;
      seen.add(id);
      motions.push({ id, file: entry.name, label: labelFor(id), version: entry.url, clip, source: file.gltf.scene, rest: file.rest });
    });
  }
  return motions;
}

/**
 * The library for a model, once loaded (null until then; the previous list stays while a
 * refresh of the same model loads). Bump `version` to reload after adding an animation.
 */
export function useMotionLibrary(modelId: string | null, version = 0): LibraryMotion[] | null {
  const [loaded, setLoaded] = useState<{ modelId: string; motions: LibraryMotion[] } | null>(null);
  useEffect(() => {
    if (!modelId) return;
    let live = true;
    fetchMotionLibrary(modelId).then(
      (motions) => live && setLoaded({ modelId, motions }),
      (error) => {
        console.warn("Motion library unavailable:", error);
        if (live) setLoaded({ modelId, motions: [] });
      },
    );
    return () => {
      live = false;
    };
  }, [modelId, version]);
  // Another character's list (or none) never leaks through while switching.
  return modelId && loaded?.modelId === modelId ? loaded.motions : null;
}

/* ---------- retargeting ---------- */

/** Bones without a meaningful direction (no single child): only their change from rest is copied. */
const UNDIRECTED = new Set(["BoneRoot", "Hip", "Pelvis"]);
const AXIS_Y = new THREE.Vector3(0, 1, 0);

/** The source rig posed at every key time: root-space bone rotations and the Hip position. */
type SourceFrames = { times: number[]; rotations: Map<string, Float32Array>; hip: Float32Array };
const sampled = new WeakMap<THREE.AnimationClip, SourceFrames>();

function sampleSource(motion: LibraryMotion): SourceFrames {
  const cached = sampled.get(motion.clip);
  if (cached) return cached;

  const { source, clip } = motion;
  const rest = motion.rest!;
  const longest = clip.tracks.reduce((a, b) => (b.times.length > a.times.length ? b : a), clip.tracks[0]);
  const times = longest ? Array.from(longest.times) : [0];
  const objects = findRig(source)!;

  const mixer = new THREE.AnimationMixer(source);
  const action = mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();

  const rotations = new Map(rest.order.map((b) => [b.name, new Float32Array(times.length * 4)]));
  const hip = new Float32Array(times.length * 3);
  const rootInverse = new THREE.Matrix4();
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();

  times.forEach((t, i) => {
    mixer.setTime(t);
    source.updateMatrixWorld(true);
    rootInverse.copy(source.matrixWorld).invert();
    for (const bone of rest.order) {
      m.multiplyMatrices(rootInverse, objects.get(bone.name)!.matrixWorld).decompose(p, q, s);
      q.toArray(rotations.get(bone.name)!, i * 4);
      if (bone.name === "Hip") p.toArray(hip, i * 3);
    }
  });

  action.stop(); // puts the source rig back in its rest pose
  mixer.uncacheRoot(source);
  const frames = { times, rotations, hip };
  sampled.set(clip, frames);
  return frames;
}

/**
 * Map a library clip onto a target rig with the same bone names — the character it was made
 * for, another Tripo character, or a rig made with the auto-rig tool:
 * - the source is posed at every key time and read in world (root) space;
 * - each target bone takes the source bone's rotation *change* from its rest pose, applied in
 *   world space after turning the target's rest bone to point where the source's rest bone
 *   points — so an A-pose clip drives a rig built in any pose, whatever its bone axes;
 * - bones the source lacks keep their rest pose relative to their parent;
 * - the Hip follows the source's height above the ankles and its sway, scaled by leg length,
 *   in place (the straight-line travel of a walk/run is removed);
 * - both characters are turned to face the same way first.
 * For the rig the clip was made for this reproduces the clip exactly.
 */
export function retargetMotion(motion: LibraryMotion, target: RigRest): THREE.AnimationClip {
  const source = motion.rest!;
  const frames = sampleSource(motion);
  const n = frames.times.length;

  const facing = new THREE.Quaternion().setFromUnitVectors(source.forward, target.forward);
  const facingInverse = facing.clone().invert();
  const scale = target.legLength / source.legLength;

  // Per bone: target world rotation = facing · source(t) · K  (K is constant).
  const constants = new Map<string, THREE.Quaternion>();
  for (const bone of target.order) {
    const from = source.bones.get(bone.name);
    if (!from || !frames.rotations.has(bone.name)) continue;
    // Swing only (shortest arc): lining up the roll too was tried, and twists sleeves and
    // wrists badly when the two rest poses differ a lot (arm raised vs. hanging).
    const align = UNDIRECTED.has(bone.name)
      ? new THREE.Quaternion()
      : new THREE.Quaternion().setFromUnitVectors(
          AXIS_Y.clone().applyQuaternion(bone.world.q),
          AXIS_Y.clone().applyQuaternion(from.world.q).applyQuaternion(facing),
        );
    constants.set(
      bone.name,
      from.world.q.clone().invert().multiply(facingInverse).multiply(align).multiply(bone.world.q),
    );
  }

  const hipPath = hipPositions(frames, source, target, facing, scale);

  const rotationValues = new Map(target.order.map((b) => [b.name, new Float32Array(n * 4)]));
  const hipValues = new Float32Array(n * 3);
  const worldQ = new Map<string, THREE.Quaternion>();
  const worldM = new Map<string, THREE.Matrix4>();
  const q = new THREE.Quaternion();
  const parentQ = new THREE.Quaternion();
  const hipLocal = new THREE.Vector3();
  const baseQ = new Map(
    [...target.base].map(([name, matrix]) => {
      const r = new THREE.Quaternion();
      matrix.decompose(new THREE.Vector3(), r, new THREE.Vector3());
      return [name, r];
    }),
  );

  for (let i = 0; i < n; i++) {
    for (const bone of target.order) {
      const parentMatrix = bone.parent ? worldM.get(bone.parent)! : target.base.get(bone.name)!;
      parentQ.copy(bone.parent ? worldQ.get(bone.parent)! : baseQ.get(bone.name)!);

      const k = constants.get(bone.name);
      const world = k
        ? q.fromArray(frames.rotations.get(bone.name)!, i * 4).premultiply(facing).multiply(k).clone()
        : parentQ.clone().multiply(bone.local.q);
      const local = parentQ.clone().invert().multiply(world);
      local.toArray(rotationValues.get(bone.name)!, i * 4);

      let position = bone.local.p;
      if (bone.name === "Hip") {
        position = hipLocal.fromArray(hipPath, i * 3).applyMatrix4(parentMatrix.clone().invert());
        position.toArray(hipValues, i * 3);
      }
      worldQ.set(bone.name, world);
      worldM.set(bone.name, new THREE.Matrix4().multiplyMatrices(parentMatrix, new THREE.Matrix4().compose(position, local, bone.local.s)));
    }
  }

  const tracks: THREE.KeyframeTrack[] = [];
  for (const bone of target.order) {
    // Bones the source doesn't animate keep their rest rotation relative to the parent: no track.
    if (!constants.has(bone.name)) continue;
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, frames.times, Array.from(rotationValues.get(bone.name)!)));
  }
  if (target.bones.has("Hip")) {
    tracks.push(new THREE.VectorKeyframeTrack("Hip.position", frames.times, Array.from(hipValues)));
  }

  return new THREE.AnimationClip(`${libraryKey(motion.id)}#${motion.version}`, motion.clip.duration, tracks);
}

/**
 * The target Hip's root-space position at every key time: the source's height above its
 * ankles and its horizontal sway (turned to the target's facing), scaled by leg length, with
 * the straight-line travel between the first and last frame removed so the model stays in place.
 */
function hipPositions(
  frames: SourceFrames,
  source: RigRest,
  target: RigRest,
  facing: THREE.Quaternion,
  scale: number,
): Float32Array {
  const n = frames.times.length;
  const sRest = source.bones.get("Hip")!.world.p;
  const tRest = target.bones.get("Hip")!.world.p;

  const offsets = Array.from({ length: n }, (_, i) =>
    new THREE.Vector3().fromArray(frames.hip, i * 3).sub(sRest).applyQuaternion(facing).multiplyScalar(scale),
  );
  const heights = Array.from({ length: n }, (_, i) => target.ankleHeight + (frames.hip[i * 3 + 1] - source.ankleHeight) * scale);

  const flat = (v: THREE.Vector3) => v.clone().projectOnPlane(UP);
  const start = flat(offsets[0]);
  const travel = flat(offsets[n - 1]).sub(start);
  const t0 = frames.times[0];
  const span = frames.times[n - 1] - t0 || 1;

  const out = new Float32Array(n * 3);
  offsets.forEach((offset, i) => {
    const u = (frames.times[i] - t0) / span;
    const p = flat(offset).sub(start).addScaledVector(travel, -u).add(tRest);
    p.y = heights[i];
    p.toArray(out, i * 3);
  });
  return out;
}

/* ---------- names ---------- */

const slug = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

const labelFor = (id: string) => {
  const words = id.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
