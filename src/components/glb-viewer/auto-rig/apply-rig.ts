import * as THREE from "three";
import { boneSpecs, createBones, type BodyAxes, type BoneSpec, type Markers } from "./rig-template";
import type { SkinInput, SkinOutput } from "./skin-weights";

/* ---------- the model's geometry in root space ---------- */

export type MeshPart = { mesh: THREE.Mesh; start: number; count: number };

export type ModelGeometry = {
  parts: MeshPart[];
  positions: Float32Array;
  index: Uint32Array;
  bounds: THREE.Box3;
  centroid: THREE.Vector3;
};

/** Every (unskinned) mesh's vertices in the model's root space, plus its triangles. */
export function collectGeometry(root: THREE.Object3D): ModelGeometry {
  root.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh && !(o instanceof THREE.SkinnedMesh) && o.geometry.attributes.position) meshes.push(o);
  });

  const total = meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0);
  const triangles = meshes.reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.attributes.position.count), 0);
  const positions = new Float32Array(total * 3);
  const index = new Uint32Array(triangles);
  const parts: MeshPart[] = [];
  const bounds = new THREE.Box3();
  const sum = new THREE.Vector3();
  const v = new THREE.Vector3();
  const m = new THREE.Matrix4();
  let start = 0;
  let at = 0;

  for (const mesh of meshes) {
    const position = mesh.geometry.attributes.position;
    m.multiplyMatrices(rootInverse, mesh.matrixWorld);
    for (let i = 0; i < position.count; i++) {
      // fromBufferAttribute de-quantizes (KHR_mesh_quantization) for us.
      v.fromBufferAttribute(position, i).applyMatrix4(m);
      v.toArray(positions, (start + i) * 3);
      bounds.expandByPoint(v);
      sum.add(v);
    }
    const source = mesh.geometry.index;
    if (source) for (let i = 0; i < source.count; i++) index[at++] = source.getX(i) + start;
    else for (let i = 0; i < position.count; i++) index[at++] = i + start;
    parts.push({ mesh, start, count: position.count });
    start += position.count;
  }
  return { parts, positions, index, bounds, centroid: sum.divideScalar(Math.max(1, total)) };
}

/* ---------- skin weights (in a worker) ---------- */

/** Which bones may share a vertex with each deforming bone: itself, parent, children, siblings. */
function blendSets(specs: BoneSpec[]): Pick<SkinInput, "segments" | "joints" | "blend" | "limbs"> {
  const deform = specs.filter((s) => s.deform);
  const segmentOf = new Map(deform.map((s, i) => [s.name, i]));
  const parentOf = new Map(specs.map((s) => [s.name, s.parent]));
  const related = (a: string, b: string) =>
    a === b ||
    parentOf.get(a) === b ||
    parentOf.get(b) === a ||
    parentOf.get(a) === parentOf.get(b) ||
    // Skirts and robes hang between the legs: let the two shins share them too.
    (a.endsWith("_Calf") && b.endsWith("_Calf"));

  const segments = new Float32Array(deform.length * 6);
  deform.forEach((s, i) => {
    s.head.toArray(segments, i * 6);
    s.tail.toArray(segments, i * 6 + 3);
  });
  return {
    segments,
    joints: Uint8Array.from(deform.map((s) => specs.indexOf(s))),
    blend: deform.map((a) => deform.filter((b) => related(a.name, b.name)).map((b) => segmentOf.get(b.name)!)),
    // Hands often rest on a belt or a skirt: only arm-labelled surface that connects to the
    // shoulder (or is a shell of its own, like a bracelet) stays with the arm.
    limbs: (["L", "R"] as const).map((side) => ({
      members: ["Clavicle", "Upperarm", "Forearm", "Hand"].map((n) => segmentOf.get(`${side}_${n}`)!),
      anchors: ["Clavicle", "Upperarm"].map((n) => segmentOf.get(`${side}_${n}`)!),
    })),
  };
}

export function computeWeightsInWorker(
  geometry: ModelGeometry,
  specs: BoneSpec[],
  onProgress: (stage: string) => void,
): Promise<SkinOutput> {
  const height = geometry.bounds.max.y - geometry.bounds.min.y;
  const input: SkinInput = {
    positions: geometry.positions.slice(),
    index: geometry.index.slice(),
    ...blendSets(specs),
    height,
  };
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./skin.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event) => {
      const data = event.data;
      if (data.type === "progress") onProgress(data.stage);
      else {
        worker.terminate();
        if (data.type === "done") resolve({ joints: data.joints, weights: data.weights });
        else reject(new Error(data.message));
      }
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "Skin weight worker failed"));
    };
    worker.postMessage(input, [input.positions.buffer, input.index.buffer]);
  });
}

/* ---------- put the rig on the model (preview), and take it off again ---------- */

export type AppliedRig = {
  specs: BoneSpec[];
  bones: Map<string, THREE.Bone>;
  skin: SkinOutput;
  parts: { part: MeshPart; skinned: THREE.SkinnedMesh }[];
  /** Colour the model by the bone that moves each area most (to check the weights). */
  showRegions: (on: boolean) => void;
  undo: () => void;
};

/** One clearly different colour per bone (BoneRoot, Hip, Pelvis, Waist, … in rig order). */
const REGION_COLORS = [
  "#000000", "#000000", "#facc15", "#f97316", "#ef4444", "#ec4899", "#a855f7", "#22c55e",
  // left: thigh, calf, foot, toe, clavicle, upper arm, forearm, hand
  "#3b82f6", "#06b6d4", "#14b8a6", "#0ea5e9", "#84cc16", "#8b5cf6", "#6366f1", "#d946ef",
  // right
  "#be123c", "#b45309", "#a16207", "#9f1239", "#4d7c0f", "#7e22ce", "#1d4ed8", "#0f766e",
].map((hex) => new THREE.Color(hex).toArray().map((c) => Math.round(c * 255)));

function regionColors(skin: SkinOutput, start: number, count: number): Uint8Array {
  const out = new Uint8Array(count * 3);
  for (let i = 0; i < count; i++) out.set(REGION_COLORS[skin.joints[(start + i) * 4] % REGION_COLORS.length], i * 3);
  return out;
}

export function applyRig(
  root: THREE.Object3D,
  geometry: ModelGeometry,
  markers: Markers,
  axes: BodyAxes,
  skin: SkinOutput,
): AppliedRig {
  const height = geometry.bounds.max.y - geometry.bounds.min.y;
  const specs = boneSpecs(markers, axes, height);
  const bones = createBones(specs, axes);
  const boneRoot = bones.get("BoneRoot")!;
  root.add(boneRoot);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(specs.map((s) => bones.get(s.name)!));

  const parts = geometry.parts.map((part) => {
    const { mesh, start, count } = part;
    const g = mesh.geometry;
    g.setAttribute("skinIndex", new THREE.BufferAttribute(skin.joints.subarray(start * 4, (start + count) * 4), 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(skin.weights.subarray(start * 4, (start + count) * 4), 4, true));
    const skinned = new THREE.SkinnedMesh(g, mesh.material);
    skinned.name = mesh.name;
    skinned.position.copy(mesh.position);
    skinned.quaternion.copy(mesh.quaternion);
    skinned.scale.copy(mesh.scale);
    skinned.castShadow = mesh.castShadow;
    skinned.receiveShadow = mesh.receiveShadow;
    // A skinned bounding sphere means skinning a million vertices on the CPU; just draw it.
    skinned.frustumCulled = false;
    const parent = mesh.parent!;
    parent.add(skinned);
    parent.remove(mesh);
    skinned.updateMatrixWorld(true);
    skinned.bind(skeleton, skinned.matrixWorld);
    return { part, skinned };
  });

  const regionMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });
  const materials = new Map(parts.map(({ skinned }) => [skinned, skinned.material]));
  let regionsOn = false;
  const showRegions = (on: boolean) => {
    if (on === regionsOn) return;
    regionsOn = on;
    for (const { part, skinned } of parts) {
      const g = skinned.geometry;
      if (on) {
        materials.set(skinned, skinned.material);
        g.setAttribute("color", new THREE.BufferAttribute(regionColors(skin, part.start, part.count), 3, true));
        skinned.material = regionMaterial;
      } else {
        g.deleteAttribute("color");
        skinned.material = materials.get(skinned)!;
      }
    }
  };

  return {
    specs,
    bones,
    skin,
    parts,
    showRegions,
    undo() {
      showRegions(false);
      regionMaterial.dispose();
      for (const { part, skinned } of parts) {
        const parent = skinned.parent;
        parent?.add(part.mesh);
        parent?.remove(skinned);
        part.mesh.material = skinned.material;
        part.mesh.geometry.deleteAttribute("skinIndex");
        part.mesh.geometry.deleteAttribute("skinWeight");
      }
      root.remove(boneRoot);
      skeleton.dispose();
    },
  };
}

/* ---------- what the server needs to write the rig into the .glb ---------- */

export type RigSaveMeta = {
  bones: { name: string; parent: string | null; translation: number[]; rotation: number[] }[];
  primitives: { node: number; mesh: number; primitive: number; part: number; count: number; inverseBindMatrices: number[] }[];
};

/**
 * Bone nodes (local transforms) and, per glTF primitive, where its skin data goes and the
 * inverse bind matrices of its node. Joint/weight arrays are sent alongside as binary parts.
 */
/** The part of GLTFLoader's parser used here: which glTF node/mesh/primitive made an object. */
export type GltfAssociations = { associations: { get(object: THREE.Object3D): unknown } };

export function rigSaveData(root: THREE.Object3D, rig: AppliedRig, parser: GltfAssociations) {
  root.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  const inRoot = (o: THREE.Object3D) => new THREE.Matrix4().multiplyMatrices(rootInverse, o.matrixWorld);

  const bones = rig.specs.map((spec) => {
    const bone = rig.bones.get(spec.name)!;
    return {
      name: spec.name,
      parent: spec.parent,
      translation: bone.position.toArray(),
      rotation: bone.quaternion.toArray(),
    };
  });
  const boneInverse = rig.specs.map((s) => inRoot(rig.bones.get(s.name)!).invert());

  const primitives = rig.parts.map(({ part, skinned }, i) => {
    const own = parser.associations.get(part.mesh) as { meshes?: number; primitives?: number; nodes?: number } | undefined;
    const parentAssoc = part.mesh.parent && (parser.associations.get(part.mesh.parent) as { nodes?: number } | undefined);
    const node = own?.nodes ?? parentAssoc?.nodes;
    if (own?.meshes === undefined || own.primitives === undefined || node === undefined) {
      throw new Error(`Can't locate mesh "${part.mesh.name}" in the .glb`);
    }
    const meshMatrix = inRoot(skinned);
    const inverseBindMatrices = boneInverse.flatMap((inv) => inv.clone().multiply(meshMatrix).toArray());
    return { node, mesh: own.meshes, primitive: own.primitives, part: i, count: part.count, inverseBindMatrices };
  });

  const blobs = rig.parts.map(({ part }) => ({
    joints: new Blob([Uint16Array.from(rig.skin.joints.subarray(part.start * 4, (part.start + part.count) * 4))]),
    weights: new Blob([rig.skin.weights.slice(part.start * 4, (part.start + part.count) * 4)]),
  }));
  return { meta: { bones, primitives } satisfies RigSaveMeta, blobs };
}
