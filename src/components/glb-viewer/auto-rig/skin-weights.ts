/**
 * Automatic skin weights for the auto-rig (pure data in, data out — runs in a worker).
 *
 * 1. Vertices are welded by position (UV seams split them; weights must not).
 * 2. Each vertex is labelled with the nearest bone it can *see*: the straight line to the
 *    bone must not cross the surface (as Blender's / Pinocchio's automatic weights do). A hand
 *    resting on a hip is behind the hand's own skin, so the hip stays with the pelvis. When no
 *    bone is visible — cloth, hair, loose shells — the nearest one is used, which keeps both
 *    faces of a thin panel on the same bone.
 * 3. Weights blend the label's bone with its neighbours in the skeleton (parent, children,
 *    siblings, and the other leg for skirts) by inverse distance⁴; the 4 largest are kept,
 *    as 8-bit normalized values.
 */

import { TriangleBVH } from "./triangle-bvh";

export type SkinInput = {
  /** Root-space xyz of every vertex of every mesh, concatenated. */
  positions: Float32Array;
  /** Triangles as indices into `positions` (already offset per mesh). */
  index: Uint32Array;
  /** Per deforming bone: head xyz, tail xyz. */
  segments: Float32Array;
  /** Joint index (in the skin) of each segment. */
  joints: Uint8Array;
  /** For each segment, the segments it may blend with (itself included). */
  blend: number[][];
  /**
   * Limbs whose labels must stay attached: a connected patch labelled with `members` that
   * reaches none of the `anchors` but borders other parts is cloth the limb only touches.
   */
  limbs: { members: number[]; anchors: number[] }[];
  /** Body height, to scale tolerances. */
  height: number;
};

export type SkinOutput = { joints: Uint8Array; weights: Uint8Array };

/** Bones tried for visibility per vertex, nearest first. */
const VISIBILITY_CANDIDATES = 4;
/** Cosine between the surface normal and the way to a bone above which the bone is "outside". */
const MAX_OUTWARD = 0.3;

export function computeSkinWeights(input: SkinInput, progress?: (stage: string) => void): SkinOutput {
  const { positions, index, segments, joints, blend, limbs, height } = input;
  const vertexCount = positions.length / 3;
  const segmentCount = segments.length / 6;

  progress?.("Welding vertices");
  const { weldOf, weldCount, firstVertex } = weld(positions, height * 1e-5);

  progress?.("Indexing triangles");
  const bvh = new TriangleBVH(positions, index);
  const normals = weldedNormals(positions, index, weldOf, weldCount);

  progress?.("Finding visible bones");
  const label = new Int32Array(weldCount);
  const closest = new Float32Array(segmentCount * 3);
  const distance = new Float32Array(segmentCount);
  const byDistance = Array.from({ length: segmentCount }, (_, i) => i);
  const point = new Float32Array(3);
  const blind: number[] = [];
  for (let w = 0; w < weldCount; w++) {
    const v = firstVertex[w] * 3;
    const px = positions[v], py = positions[v + 1], pz = positions[v + 2];
    for (let s = 0; s < segmentCount; s++) {
      distance[s] = segmentDistanceSq(px, py, pz, segments, s, point);
      closest.set(point, s * 3);
    }
    byDistance.sort((a, b) => distance[a] - distance[b]);
    label[w] = byDistance[0];
    let seen = false;
    const nx = normals[w * 3], ny = normals[w * 3 + 1], nz = normals[w * 3 + 2];
    for (let k = 0; k < VISIBILITY_CANDIDATES; k++) {
      const s = byDistance[k];
      const cx = closest[s * 3], cy = closest[s * 3 + 1], cz = closest[s * 3 + 2];
      // The bone must lie *inside*, behind the surface: a belt under a resting hand faces the
      // hand, which is outside — the belt belongs to the waist behind it.
      const inward = (cx - px) * nx + (cy - py) * ny + (cz - pz) * nz <= MAX_OUTWARD * Math.sqrt(distance[s]);
      if (inward && !bvh.segmentHits(px, py, pz, cx, cy, cz)) {
        label[w] = s;
        seen = true;
        break;
      }
    }
    if (!seen) blind.push(w);
    if (w % 100_000 === 0 && w > 0) progress?.(`Finding visible bones (${Math.round((w / weldCount) * 100)}%)`);
  }

  progress?.("Placing cloth and hair");
  // Layers outside the body (cloth, hair, accessories) see no bone. Give each to the bone it is
  // nearest to *relative to that body part's thickness*, learned from the vertices that do see
  // their bone: a belt 9 cm from the hip (thick) goes with the hip, not with a wrist 4 cm away.
  const radius = partRadii(label, blind, firstVertex, positions, segments, segmentCount, height);
  for (const w of blind) {
    const v = firstVertex[w] * 3;
    let best = label[w];
    let bestScore = Infinity;
    for (let s = 0; s < segmentCount; s++) {
      const score = Math.sqrt(segmentDistanceSq(positions[v], positions[v + 1], positions[v + 2], segments, s)) / radius[s];
      if (score < bestScore) {
        bestScore = score;
        best = s;
      }
    }
    label[w] = best;
  }

  progress?.("Detaching hands from cloth");
  detachLimbs(label, weldedAdjacency(index, weldOf, weldCount), limbs, segmentCount);

  progress?.("Blending weights");
  const outJoints = new Uint8Array(vertexCount * 4);
  const outWeights = new Uint8Array(vertexCount * 4);
  const welded = new Uint8Array(weldCount * 8); // 4 joints + 4 weights per welded vertex
  const eps = (height * 1e-4) ** 4;
  const candidates: { joint: number; w: number }[] = [];

  for (let w = 0; w < weldCount; w++) {
    const v = firstVertex[w] * 3;
    candidates.length = 0;
    for (const s of blend[label[w]]) {
      const d2 = segmentDistanceSq(positions[v], positions[v + 1], positions[v + 2], segments, s);
      candidates.push({ joint: joints[s], w: 1 / (d2 * d2 + eps) });
    }
    candidates.sort((a, b) => b.w - a.w);
    const top = candidates.slice(0, 4);
    quantize(top, welded, w * 8);
  }

  for (let i = 0; i < vertexCount; i++) {
    const src = weldOf[i] * 8;
    for (let k = 0; k < 4; k++) {
      outJoints[i * 4 + k] = welded[src + k];
      outWeights[i * 4 + k] = welded[src + 4 + k];
    }
  }
  return { joints: outJoints, weights: outWeights };
}

/**
 * Each body part's thickness: the 90th percentile of the distance from its bone to the
 * vertices that see it. Parts nobody sees get a default of 5% of body height.
 */
function partRadii(
  label: Int32Array,
  blind: number[],
  firstVertex: Int32Array,
  positions: Float32Array,
  segments: Float32Array,
  segmentCount: number,
  height: number,
): Float32Array {
  const isBlind = new Uint8Array(label.length);
  for (const w of blind) isBlind[w] = 1;
  const distances: number[][] = Array.from({ length: segmentCount }, () => []);
  // A sample is plenty (and keeps the sort cheap on million-vertex models).
  const stride = Math.max(1, Math.floor(label.length / 200_000));
  for (let w = 0; w < label.length; w += stride) {
    if (isBlind[w]) continue;
    const v = firstVertex[w] * 3;
    distances[label[w]].push(Math.sqrt(segmentDistanceSq(positions[v], positions[v + 1], positions[v + 2], segments, label[w])));
  }
  return Float32Array.from(distances, (list) => {
    if (list.length < 20) return height * 0.05;
    list.sort((a, b) => a - b);
    return Math.max(list[Math.floor(list.length * 0.9)], height * 0.01);
  });
}

/** Unit area-weighted normal per welded vertex (zero for isolated or degenerate ones). */
function weldedNormals(positions: Float32Array, index: Uint32Array, weldOf: Int32Array, weldCount: number) {
  const normals = new Float32Array(weldCount * 3);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
    const e1x = positions[b] - positions[a], e1y = positions[b + 1] - positions[a + 1], e1z = positions[b + 2] - positions[a + 2];
    const e2x = positions[c] - positions[a], e2y = positions[c + 1] - positions[a + 1], e2z = positions[c + 2] - positions[a + 2];
    const fx = e1y * e2z - e1z * e2y, fy = e1z * e2x - e1x * e2z, fz = e1x * e2y - e1y * e2x;
    for (let k = 0; k < 3; k++) {
      const w = weldOf[index[t + k]] * 3;
      normals[w] += fx;
      normals[w + 1] += fy;
      normals[w + 2] += fz;
    }
  }
  for (let w = 0; w < weldCount * 3; w += 3) {
    const len = Math.hypot(normals[w], normals[w + 1], normals[w + 2]);
    if (len > 0) for (let k = 0; k < 3; k++) normals[w + k] /= len;
  }
  return normals;
}

/** Neighbours of each welded vertex along triangle edges (CSR; duplicates are harmless). */
function weldedAdjacency(index: Uint32Array, weldOf: Int32Array, weldCount: number) {
  const offsets = new Int32Array(weldCount + 1);
  for (let i = 0; i < index.length; i++) offsets[weldOf[index[i]] + 1] += 2;
  for (let w = 0; w < weldCount; w++) offsets[w + 1] += offsets[w];
  const fill = offsets.slice(0, weldCount);
  const neighbours = new Int32Array(offsets[weldCount]);
  for (let t = 0; t < index.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = weldOf[index[t + e]];
      neighbours[fill[a]++] = weldOf[index[t + ((e + 1) % 3)]];
      neighbours[fill[a]++] = weldOf[index[t + ((e + 2) % 3)]];
    }
  }
  return { offsets, neighbours };
}

/**
 * Takes limb labels off surface the limb merely touches. Each connected patch labelled with a
 * limb's bones must either reach the limb's anchors (the real arm, through the shoulder) or be
 * a separate shell (a bracelet); anything else — a belt under a resting hand, a skirt panel
 * between the hands — is relabelled from the body around it, grown across the surface.
 */
function detachLimbs(
  label: Int32Array,
  { offsets, neighbours }: { offsets: Int32Array; neighbours: Int32Array },
  limbs: SkinInput["limbs"],
  segmentCount: number,
) {
  const count = label.length;
  const limbOf = new Int32Array(segmentCount).fill(-1);
  const isAnchor = new Uint8Array(segmentCount);
  limbs.forEach((limb, i) => {
    for (const s of limb.members) limbOf[s] = i;
    for (const s of limb.anchors) isAnchor[s] = 1;
  });

  const visited = new Uint8Array(count);
  const loose = new Uint8Array(count);
  const patch: number[] = [];
  for (let start = 0; start < count; start++) {
    const limb = limbOf[label[start]];
    if (limb < 0 || visited[start]) continue;
    patch.length = 0;
    patch.push(start);
    visited[start] = 1;
    let anchored = false;
    let bordered = false;
    for (let i = 0; i < patch.length; i++) {
      const w = patch[i];
      if (isAnchor[label[w]]) anchored = true;
      for (let k = offsets[w]; k < offsets[w + 1]; k++) {
        const n = neighbours[k];
        if (limbOf[label[n]] !== limb) bordered = true;
        else if (!visited[n]) {
          visited[n] = 1;
          patch.push(n);
        }
      }
    }
    if (!anchored && bordered) for (const w of patch) loose[w] = 1;
  }

  // Grow body labels into the loose patches, breadth first from their non-limb borders.
  const queue: number[] = [];
  for (let w = 0; w < count; w++) {
    if (loose[w] || limbOf[label[w]] >= 0) continue;
    for (let k = offsets[w]; k < offsets[w + 1]; k++) {
      if (loose[neighbours[k]]) {
        queue.push(w);
        break;
      }
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const w = queue[i];
    for (let k = offsets[w]; k < offsets[w + 1]; k++) {
      const n = neighbours[k];
      if (!loose[n]) continue;
      loose[n] = 0;
      label[n] = label[w];
      queue.push(n);
    }
  }
}

/** Squared distance from a point to segment `s` (head → tail); the closest point goes to `out`. */
function segmentDistanceSq(px: number, py: number, pz: number, seg: Float32Array, s: number, out?: Float32Array): number {
  const o = s * 6;
  const ax = seg[o], ay = seg[o + 1], az = seg[o + 2];
  const bx = seg[o + 3] - ax, by = seg[o + 4] - ay, bz = seg[o + 5] - az;
  const len2 = bx * bx + by * by + bz * bz;
  let t = len2 > 0 ? ((px - ax) * bx + (py - ay) * by + (pz - az) * bz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + bx * t, cy = ay + by * t, cz = az + bz * t;
  if (out) {
    out[0] = cx;
    out[1] = cy;
    out[2] = cz;
  }
  const dx = px - cx, dy = py - cy, dz = pz - cz;
  return dx * dx + dy * dy + dz * dz;
}

/** Vertices at the same position (within `tolerance`) share one welded id. */
function weld(positions: Float32Array, tolerance: number) {
  const n = positions.length / 3;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, positions[i * 3]);
    minY = Math.min(minY, positions[i * 3 + 1]);
    minZ = Math.min(minZ, positions[i * 3 + 2]);
  }
  const ids = new Map<number, number>();
  const weldOf = new Int32Array(n);
  const first: number[] = [];
  const q = (value: number, min: number) => Math.min(131071, Math.round((value - min) / tolerance));
  for (let i = 0; i < n; i++) {
    const key = (q(positions[i * 3], minX) * 131072 + q(positions[i * 3 + 1], minY)) * 131072 + q(positions[i * 3 + 2], minZ);
    let id = ids.get(key);
    if (id === undefined) {
      id = first.length;
      ids.set(key, id);
      first.push(i);
    }
    weldOf[i] = id;
  }
  return { weldOf, weldCount: first.length, firstVertex: Int32Array.from(first) };
}

/** Normalize to 8-bit weights that sum to exactly 255 (largest remainder). */
function quantize(top: { joint: number; w: number }[], out: Uint8Array, offset: number) {
  const total = top.reduce((sum, c) => sum + c.w, 0) || 1;
  const scaled = top.map((c) => (c.w / total) * 255);
  const floors = scaled.map(Math.floor);
  let rest = 255 - floors.reduce((a, b) => a + b, 0);
  const order = scaled.map((v, i) => ({ i, r: v - floors[i] })).sort((a, b) => b.r - a.r);
  for (const { i } of order) {
    if (rest <= 0) break;
    floors[i]++;
    rest--;
  }
  for (let k = 0; k < 4; k++) {
    out[offset + k] = k < top.length ? top[k].joint : 0;
    out[offset + 4 + k] = k < top.length ? floors[k] : 0;
  }
}
