"use client";

import { useEffect, useState } from "react";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { findRig } from "./tripo-rig";

/**
 * A character's motion library: animation-only .glb files — Tripo exports of the rigged model
 * with an animation applied (skeleton + one clip, no mesh) — added from the viewer into
 * public/animations/<character id>/<name>.glb (see src/lib/animation-library.ts). Clips are
 * mapped onto the model by bone name. A model without any has no animation list.
 */

export const LIBRARY_PREFIX = "library:";

type BoneRest = { q: THREE.Quaternion; p: THREE.Vector3 };

/** A rig's rest pose, captured before anything plays. */
export type RigRest = {
  bones: Map<string, BoneRest>;
  /** Thigh → ankle, in the rig's local units (to scale hip motion between body sizes). */
  legLength: number;
  /** The Hip's parent bone (BoneRoot on Tripo rigs), if it is one — it may be animated too. */
  hipParent: string | null;
  /** Rest rotation from the Hip's parent frame to the model root frame. */
  hipParentQ: THREE.Quaternion;
};

export type LibraryMotion = {
  /** The name given when adding it ("walk", "fold_arms"). */
  id: string;
  label: string;
  /** File URL incl. its version — part of the mixer clip name, so a replaced file gets a fresh action. */
  version: string;
  clip: THREE.AnimationClip;
  rest: RigRest;
};

/** What the viewer selects (`library:walk`); the scene resolves it to the current clip. */
export const libraryKey = (id: string) => `${LIBRARY_PREFIX}${id}`;

export function captureRigRest(root: THREE.Object3D): RigRest | null {
  const rig = findRig(root);
  if (!rig) return null;
  const bones = new Map<string, BoneRest>();
  rig.forEach((bone, name) => bones.set(name, { q: bone.quaternion.clone(), p: bone.position.clone() }));

  const calf = rig.get("L_Calf")!;
  const foot = rig.get("L_Foot");
  const legLength = calf.position.length() + (foot ? foot.position.length() : calf.position.length());

  root.updateMatrixWorld(true);
  const hipParent = rig.get("Hip")!.parent;
  const hipParentName = hipParent && rig.get(hipParent.name) === hipParent ? hipParent.name : null;
  const hipParentQ = new THREE.Quaternion();
  if (hipParent) {
    new THREE.Matrix4()
      .multiplyMatrices(root.matrixWorld.clone().invert(), hipParent.matrixWorld)
      .decompose(new THREE.Vector3(), hipParentQ, new THREE.Vector3());
  }
  return { bones, legLength: legLength || 1, hipParent: hipParentName, hipParentQ };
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
    if (!file?.rest) continue; // unreadable, or not a rig we can map
    file.gltf.animations.forEach((clip, i) => {
      // Named by the user when added ("walk"); extra clips in the same file get a suffix.
      const id = slug(i === 0 ? entry.name : `${entry.name}_${clip.name}`);
      if (!id || seen.has(id)) return;
      seen.add(id);
      motions.push({ id, label: labelFor(id), version: entry.url, clip, rest: file.rest! });
    });
  }
  return motions;
}

/**
 * The library for a model, once loaded (null until then; the previous list stays while a
 * refresh loads). Bump `version` to reload after adding an animation.
 */
export function useMotionLibrary(modelId: string | null, version = 0): LibraryMotion[] | null {
  const [motions, setMotions] = useState<LibraryMotion[] | null>(null);
  useEffect(() => {
    if (!modelId) return;
    let live = true;
    fetchMotionLibrary(modelId).then(
      (m) => live && setMotions(m),
      (error) => {
        console.warn("Motion library unavailable:", error);
        if (live) setMotions([]);
      },
    );
    return () => {
      live = false;
    };
  }, [modelId, version]);
  return motions;
}

/* ---------- retargeting ---------- */

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Map a library clip onto a target rig with the same bone names:
 * - rotations keep their offset from the rest pose: target = targetRest · sourceRest⁻¹ · source;
 * - only the Hip moves; its motion is scaled by leg length and made in-place (the horizontal
 *   drift of a walk/run is removed, the bob and sway stay), so the model stays in frame;
 * - other position/scale tracks are dropped (bone lengths stay the target's).
 */
export function retargetMotion(motion: LibraryMotion, target: RigRest): THREE.AnimationClip {
  const source = motion.rest;
  const tracks: THREE.KeyframeTrack[] = [];

  for (const track of motion.clip.tracks) {
    const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name);
    const from = source.bones.get(nodeName);
    const to = target.bones.get(nodeName);
    if (!from || !to) continue;

    if (propertyName === "quaternion") {
      const offset = to.q.clone().multiply(from.q.clone().invert());
      const values = new Float32Array(track.values.length);
      const q = new THREE.Quaternion();
      for (let i = 0; i < values.length; i += 4) {
        q.fromArray(track.values, i).premultiply(offset).toArray(values, i);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(track.name, Array.from(track.times), Array.from(values)));
    } else if (propertyName === "position" && nodeName === "Hip") {
      tracks.push(hipTrack(track, motion.clip, source, target));
    }
  }

  return new THREE.AnimationClip(`${libraryKey(motion.id)}#${motion.version}`, motion.clip.duration, tracks);
}

/**
 * The Hip's path in model space, made in-place, then expressed back in the target's frames.
 * Its parent (BoneRoot) is animated as well — a few degrees of whole-body sway — so the
 * path must be built with the parent's rotation at each frame: with the rest rotation, the
 * metre-long walk path picks up a sideways error that reads as wobble once travel is removed.
 */
function hipTrack(track: THREE.KeyframeTrack, clip: THREE.AnimationClip, source: RigRest, target: RigRest) {
  const n = track.times.length;
  const scale = target.legLength / source.legLength;
  const parent = source.hipParent;
  const parentTrack = parent ? clip.tracks.find((t) => t.name === `${parent}.quaternion`) : undefined;
  const parentAt =
    parentTrack && new THREE.QuaternionLinearInterpolant(parentTrack.times, parentTrack.values, 4, new Float32Array(4));

  const identity = new THREE.Quaternion();
  const sParentRest = (parent && source.bones.get(parent)?.q) || identity;
  const tParentRest = (parent && target.bones.get(parent)?.q) || identity;
  // World rotation above the parent (static), and the parent's rest offset between rigs.
  const sAbove = source.hipParentQ.clone().multiply(sParentRest.clone().invert());
  const tAbove = target.hipParentQ.clone().multiply(tParentRest.clone().invert());
  const parentOffset = tParentRest.clone().multiply(sParentRest.clone().invert());

  const sRest = source.bones.get("Hip")!.p.clone().applyQuaternion(source.hipParentQ);
  const tRest = target.bones.get("Hip")!.p.clone().applyQuaternion(target.hipParentQ);

  const sParent = new THREE.Quaternion();
  const toTargetParent: THREE.Quaternion[] = [];
  // Hip offset from rest in model space, scaled to the target's body size.
  const offsets = Array.from({ length: n }, (_, i) => {
    if (parentAt) sParent.fromArray(parentAt.evaluate(track.times[i]));
    else sParent.copy(sParentRest);
    toTargetParent.push(tAbove.clone().multiply(parentOffset.clone().multiply(sParent)).invert());
    return new THREE.Vector3()
      .fromArray(track.values, i * 3)
      .applyQuaternion(sAbove.clone().multiply(sParent))
      .sub(sRest)
      .multiplyScalar(scale);
  });

  // In place: remove the straight-line horizontal travel between first and last frame
  // (the stride's bob and side-to-side sway stay).
  const flat = (v: THREE.Vector3) => v.clone().projectOnPlane(UP);
  const start = flat(offsets[0]);
  const travel = flat(offsets[n - 1]).sub(start);
  const t0 = track.times[0];
  const span = track.times[n - 1] - t0 || 1;

  const values: number[] = [];
  offsets.forEach((offset, i) => {
    const u = (track.times[i] - t0) / span;
    offset.sub(start).addScaledVector(travel, -u).add(tRest).applyQuaternion(toTargetParent[i]);
    values.push(offset.x, offset.y, offset.z);
  });
  return new THREE.VectorKeyframeTrack(track.name, Array.from(track.times), values);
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
