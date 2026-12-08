import * as THREE from "three";
import { boneRotation, type BodyAxes } from "../auto-rig/rig-template";
import type { GltfAssociations } from "../auto-rig/apply-rig";

/**
 * Bone chains: free-form strings of bones for the parts a body rig doesn't move — a skirt
 * flap, a sash, a ponytail. Each chain is a line of points clicked on the model; it becomes one
 * bone per point (`Chain1_0`, `Chain1_1`, …, the last one an end bone), hung from an existing
 * bone of a rigged model (it follows the body) or from a static `ChainRoot` on an unrigged one.
 * Vertices within the chain's radius are weighted to it, fading out towards the radius; the
 * rest keep their weights. Everything is in the model's root space (the glTF scene).
 */

export type Chain = {
  /** Bone name prefix (`Chain1`). */
  name: string;
  points: THREE.Vector3[];
  /** Reach of the chain's influence around its line, in root units. */
  radius: number;
  /** Bone it hangs from (rigged models). Null on unrigged ones: the static ChainRoot. */
  parent: string | null;
};

export const CHAIN_ROOT = "ChainRoot";
export const CHAIN_BONE = /^(Chain\d+)_(\d+)$/;

/** Bone name of point `k` of a chain. */
export const chainBoneName = (chain: string, k: number) => `${chain}_${k}`;

/** The next free chain name (after any already in the model or in progress). */
export function nextChainName(root: THREE.Object3D, chains: Chain[]): string {
  let max = 0;
  const take = (name: string) => {
    const n = Number(/^Chain(\d+)/.exec(name)?.[1] ?? 0);
    if (n > max) max = n;
  };
  root.traverse((o) => take(o.name));
  chains.forEach((c) => take(c.name));
  return `Chain${max + 1}`;
}

/** Bones the model already has (skinned meshes' skeletons), by name. */
export function modelBones(root: THREE.Object3D): Map<string, THREE.Bone> {
  const bones = new Map<string, THREE.Bone>();
  root.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) for (const b of o.skeleton.bones) if (!bones.has(b.name)) bones.set(b.name, b);
  });
  return bones;
}

/** The bone that moves the surface near `point` most (to hang a new chain from), or null. */
export function boneNear(root: THREE.Object3D, point: THREE.Vector3): string | null {
  root.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  const v = new THREE.Vector3();
  let best: string | null = null;
  let bestD = Infinity;
  root.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh)) return;
    const toRoot = new THREE.Matrix4().multiplyMatrices(rootInverse, o.matrixWorld);
    const { position, skinIndex, skinWeight } = o.geometry.attributes as Record<string, THREE.BufferAttribute>;
    const step = Math.max(1, Math.floor(position.count / 200_000));
    for (let i = 0; i < position.count; i += step) {
      const d = v.fromBufferAttribute(position, i).applyMatrix4(toRoot).distanceToSquared(point);
      if (d >= bestD) continue;
      let joint = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, joint)) joint = k;
      const bone = o.skeleton.bones[skinIndex.getComponent(i, joint)];
      if (!bone || CHAIN_BONE.test(bone.name)) continue; // hang from the body, not another chain
      bestD = d;
      best = bone.name;
    }
  });
  return best;
}

/* ---------- applying chains to the loaded model (preview), and taking them off ---------- */

type Part = {
  mesh: THREE.SkinnedMesh;
  /** A plain mesh that was swapped for `mesh` (unrigged models). */
  original: THREE.Mesh | null;
  /** The skinned mesh's own skeleton and skin data, restored on undo. */
  before: { skeleton: THREE.Skeleton; skinIndex: THREE.BufferAttribute; skinWeight: THREE.BufferAttribute } | null;
  /** Share of each vertex taken by a chain (0–1), for the influence view. */
  influence: Float32Array;
};

export type AppliedChains = {
  /** New bones in skeleton order (ChainRoot first on unrigged models). */
  bones: THREE.Bone[];
  /** Name of each new bone's parent (a new bone, an existing one, or null for the scene root). */
  parents: (string | null)[];
  parts: Part[];
  showInfluence: (on: boolean) => void;
  undo: () => void;
};

const INFLUENCE_LOW = new THREE.Color("#334155");
const INFLUENCE_HIGH = new THREE.Color("#f43f5e");

/**
 * Put the chains on the model: bones under their parents, and every skinned mesh (or, on an
 * unrigged model, every mesh, made skinned) rebound to its skeleton plus the new bones with
 * the chains' weights blended in. The model must be in its rest pose. `undo` restores it.
 */
export function applyChains(root: THREE.Object3D, chains: Chain[], axes: BodyAxes): AppliedChains {
  root.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  const inRoot = (o: THREE.Object3D) => new THREE.Matrix4().multiplyMatrices(rootInverse, o.matrixWorld);

  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh && o.geometry.attributes.position) meshes.push(o);
  });
  const rigged = meshes.some((m) => m instanceof THREE.SkinnedMesh);
  const existing = modelBones(root);

  // ---- bones ----
  const bones: THREE.Bone[] = [];
  const parents: (string | null)[] = [];
  const attached: THREE.Bone[] = []; // added straight under an existing object (removed on undo)
  let chainRoot: THREE.Bone | null = null;
  if (!rigged) {
    chainRoot = new THREE.Bone();
    chainRoot.name = CHAIN_ROOT;
    root.add(chainRoot);
    attached.push(chainRoot);
    bones.push(chainRoot);
    parents.push(null);
  }
  /** Per chain: its bones, and the segments (point k → k+1) that carry weight. */
  const built = chains.map((chain) => {
    const parent = chainRoot ?? existing.get(chain.parent ?? "") ?? null;
    if (!parent) throw new Error(`${chain.name}: no bone "${chain.parent}" to hang from`);
    let parentWorld = inRoot(parent);
    let parentObject: THREE.Object3D = parent;
    const chainBones = chain.points.map((point, k) => {
      const next = chain.points[k + 1] ?? point.clone().add(point.clone().sub(chain.points[k - 1]));
      const world = new THREE.Matrix4().compose(
        point,
        boneRotation({ name: "", parent: null, head: point, tail: next, deform: true }, axes),
        new THREE.Vector3(1, 1, 1),
      );
      const bone = new THREE.Bone();
      bone.name = chainBoneName(chain.name, k);
      parentWorld.clone().invert().multiply(world).decompose(bone.position, bone.quaternion, bone.scale);
      parentObject.add(bone);
      if (k === 0) attached.push(bone);
      bones.push(bone);
      parents.push(parentObject.name);
      parentObject = bone;
      parentWorld = world;
      return bone;
    });
    return { chain, bones: chainBones };
  });
  root.updateMatrixWorld(true);

  // ---- weights ----
  const firstNew = (skeleton: THREE.Skeleton | null) => (skeleton ? skeleton.bones.length : 0);
  const skeletons = new Map<THREE.Skeleton | null, THREE.Skeleton>();
  const parts: Part[] = meshes.flatMap((mesh): Part[] => {
    const skinned = mesh instanceof THREE.SkinnedMesh ? mesh : null;
    if (rigged && !skinned) return []; // a static prop on a rigged model stays static
    const old = skinned?.skeleton ?? null;
    const offset = firstNew(old);

    let target = skinned;
    let original: THREE.Mesh | null = null;
    if (!target) {
      original = mesh;
      target = new THREE.SkinnedMesh(mesh.geometry, mesh.material);
      target.name = mesh.name;
      target.position.copy(mesh.position);
      target.quaternion.copy(mesh.quaternion);
      target.scale.copy(mesh.scale);
      target.castShadow = mesh.castShadow;
      target.receiveShadow = mesh.receiveShadow;
      target.frustumCulled = false;
      mesh.parent!.add(target);
      mesh.parent!.remove(mesh);
      target.updateMatrixWorld(true);
      target.bindMatrix.copy(target.matrixWorld);
      target.bindMatrixInverse.copy(target.matrixWorld).invert();
    }
    const g = target.geometry;
    const before = skinned
      ? {
          skeleton: skinned.skeleton,
          skinIndex: g.attributes.skinIndex as THREE.BufferAttribute,
          skinWeight: g.attributes.skinWeight as THREE.BufferAttribute,
        }
      : null;

    // One extended skeleton per original one (meshes sharing a skeleton keep sharing it).
    let skeleton = skeletons.get(old);
    if (!skeleton) {
      // At rest: bone world · inverse · bind matrix = mesh world.
      const meshPart = target.matrixWorld.clone().multiply(target.bindMatrix.clone().invert());
      const inverse = (b: THREE.Bone) => b.matrixWorld.clone().invert().multiply(meshPart);
      skeleton = new THREE.Skeleton([...(old?.bones ?? []), ...bones], [...(old?.boneInverses ?? []), ...bones.map(inverse)]);
      skeletons.set(old, skeleton);
    }

    const { joints, weights, influence } = blendWeights(target, inRoot(target), built, offset, before, chainRoot ? 0 : -1);
    g.setAttribute("skinIndex", new THREE.BufferAttribute(joints, 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4, true));
    target.bind(skeleton, target.bindMatrix);
    return [{ mesh: target, original, before, influence }];
  });

  // ---- influence view ----
  const influenceMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });
  const materials = new Map<THREE.SkinnedMesh, THREE.Material | THREE.Material[]>();
  let influenceOn = false;
  const showInfluence = (on: boolean) => {
    if (on === influenceOn) return;
    influenceOn = on;
    for (const part of parts) {
      const g = part.mesh.geometry;
      if (on) {
        const colors = new Float32Array(part.influence.length * 3);
        const c = new THREE.Color();
        part.influence.forEach((a, i) => c.lerpColors(INFLUENCE_LOW, INFLUENCE_HIGH, a).toArray(colors, i * 3));
        materials.set(part.mesh, part.mesh.material);
        g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
        part.mesh.material = influenceMaterial;
      } else {
        g.deleteAttribute("color");
        part.mesh.material = materials.get(part.mesh)!;
      }
    }
  };

  return {
    bones,
    parents,
    parts,
    showInfluence,
    undo() {
      showInfluence(false);
      influenceMaterial.dispose();
      for (const part of parts) {
        const g = part.mesh.geometry;
        if (part.before) {
          g.setAttribute("skinIndex", part.before.skinIndex);
          g.setAttribute("skinWeight", part.before.skinWeight);
          part.mesh.bind(part.before.skeleton, part.mesh.bindMatrix);
        } else if (part.original) {
          const parent = part.mesh.parent;
          parent?.add(part.original);
          parent?.remove(part.mesh);
          part.original.material = part.mesh.material;
          g.deleteAttribute("skinIndex");
          g.deleteAttribute("skinWeight");
        }
      }
      for (const bone of attached) bone.removeFromParent();
      skeletons.forEach((s) => s.dispose());
    },
  };
}

/**
 * Per vertex: the chain nearest relative to its radius takes a share a (1 inside half the
 * radius, easing to 0 at the radius), split between the chain bone of the nearest segment and
 * its neighbour across the closer joint; the vertex's own weights keep 1 − a. Top 4, 8-bit.
 */
function blendWeights(
  mesh: THREE.SkinnedMesh,
  toRoot: THREE.Matrix4,
  built: { chain: Chain; bones: THREE.Bone[] }[],
  /** Skeleton index of the first new bone. */
  offset: number,
  before: Part["before"],
  /** Joint that holds unrigged vertices (ChainRoot), or -1 on a rigged model. */
  restJoint: number,
) {
  const position = mesh.geometry.attributes.position as THREE.BufferAttribute;
  const count = position.count;
  const joints = new Uint16Array(count * 4);
  const weights = new Uint8Array(count * 4);
  const influence = new Float32Array(count);

  // Chain bones' skeleton indices (after ChainRoot when there is one).
  let next = offset + (restJoint >= 0 ? 1 : 0);
  const chains = built.map(({ chain, bones }) => {
    const first = next;
    next += bones.length;
    const segs = chain.points.slice(0, -1).map((a, k) => ({ a, ab: chain.points[k + 1].clone().sub(a) }));
    return { chain, first, segs };
  });

  const v = new THREE.Vector3();
  const d = new THREE.Vector3();
  const list: { joint: number; w: number }[] = [];
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(toRoot);

    let share = 0;
    let bestChain = -1;
    let bestSeg = 0;
    let bestT = 0;
    chains.forEach(({ chain, segs }, c) => {
      let nearest = Infinity;
      let seg = 0;
      let segT = 0;
      segs.forEach(({ a, ab }, k) => {
        const len2 = ab.lengthSq() || 1e-12;
        const t = THREE.MathUtils.clamp(d.subVectors(v, a).dot(ab) / len2, 0, 1);
        const dist = d.subVectors(v, a).addScaledVector(ab, -t).length();
        if (dist < nearest) {
          nearest = dist;
          seg = k;
          segT = t;
        }
      });
      let a = 1 - THREE.MathUtils.smoothstep(nearest / chain.radius, 0.5, 1);
      // Above the chain's top (behind its first point): fade out quickly, the body is there.
      if (seg === 0 && segT === 0) {
        const behind = -d.subVectors(v, segs[0].a).dot(segs[0].ab.clone().normalize());
        a *= 1 - THREE.MathUtils.smoothstep(behind / chain.radius, 0, 0.3);
      }
      if (a > share) {
        share = a;
        bestChain = c;
        bestSeg = seg;
        bestT = segT;
      }
    });
    influence[i] = share;

    list.length = 0;
    if (restJoint >= 0) list.push({ joint: restJoint, w: 1 - share });
    else if (before) {
      for (let k = 0; k < 4; k++) {
        const w = before.skinWeight.getComponent(i, k) * (1 - share);
        if (w > 0) list.push({ joint: before.skinIndex.getComponent(i, k), w });
      }
    }
    if (share > 0) {
      const { first, segs } = chains[bestChain];
      const bone = first + bestSeg;
      if (bestT < 0.5 && bestSeg > 0) {
        list.push({ joint: bone, w: share * (0.5 + bestT) }, { joint: bone - 1, w: share * (0.5 - bestT) });
      } else if (bestT >= 0.5 && bestSeg < segs.length - 1) {
        list.push({ joint: bone, w: share * (1.5 - bestT) }, { joint: bone + 1, w: share * (bestT - 0.5) });
      } else {
        list.push({ joint: bone, w: share });
      }
    }
    list.sort((x, y) => y.w - x.w);
    writeTop4(list, joints, weights, i * 4);
  }
  return { joints, weights, influence };
}

/** The 4 largest weights as 8-bit values summing to 255 (largest remainder). */
function writeTop4(list: { joint: number; w: number }[], joints: Uint16Array, weights: Uint8Array, o: number) {
  const top = list.slice(0, 4);
  const total = top.reduce((s, c) => s + c.w, 0) || 1;
  const scaled = top.map((c) => (c.w / total) * 255);
  const floors = scaled.map(Math.floor);
  let rest = 255 - floors.reduce((a, b) => a + b, 0);
  const order = scaled.map((x, k) => ({ k, r: x - floors[k] })).sort((a, b) => b.r - a.r);
  for (const { k } of order) {
    if (rest <= 0) break;
    floors[k]++;
    rest--;
  }
  for (let k = 0; k < 4; k++) {
    joints[o + k] = k < top.length ? top[k].joint : 0;
    weights[o + k] = k < top.length ? floors[k] : 0;
  }
  if (top.length === 0) weights[o] = 255; // (unreachable: every vertex keeps some weight)
}

/* ---------- what the server needs to write the chains into the .glb ---------- */

/**
 * The new bones (local transforms, parents by name) and, per glTF primitive, its skin data and
 * the inverse bind matrices of its whole skin: the file's own (unchanged) then the new bones'.
 */
export function chainsSaveData(root: THREE.Object3D, applied: AppliedChains, parser: GltfAssociations) {
  root.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  const inRoot = (o: THREE.Object3D) => new THREE.Matrix4().multiplyMatrices(rootInverse, o.matrixWorld);

  const bones = applied.bones.map((bone, i) => ({
    name: bone.name,
    parent: applied.parents[i],
    translation: bone.position.toArray(),
    rotation: bone.quaternion.toArray(),
  }));

  const primitives = applied.parts.map((part, i) => {
    const source = part.original ?? part.mesh;
    const own = parser.associations.get(source) as { meshes?: number; primitives?: number; nodes?: number } | undefined;
    const parentAssoc = source.parent && (parser.associations.get(source.parent) as { nodes?: number } | undefined);
    const node = own?.nodes ?? parentAssoc?.nodes;
    if (own?.meshes === undefined || own.primitives === undefined || node === undefined) {
      throw new Error(`Can't locate mesh "${source.name}" in the .glb`);
    }
    const meshMatrix = inRoot(part.mesh);
    const inverseBindMatrices = [
      ...(part.before?.skeleton.boneInverses ?? []).flatMap((m) => m.toArray()),
      ...applied.bones.flatMap((b) => inRoot(b).invert().multiply(meshMatrix).toArray()),
    ];
    const count = (part.mesh.geometry.attributes.position as THREE.BufferAttribute).count;
    return { node, mesh: own.meshes, primitive: own.primitives, part: i, count, inverseBindMatrices };
  });

  const blobs = applied.parts.map((part) => {
    const g = part.mesh.geometry;
    return {
      joints: new Blob([(g.attributes.skinIndex as THREE.BufferAttribute).array as Uint16Array<ArrayBuffer>]),
      weights: new Blob([(g.attributes.skinWeight as THREE.BufferAttribute).array as Uint8Array<ArrayBuffer>]),
    };
  });
  return { meta: { bones, primitives }, blobs };
}
