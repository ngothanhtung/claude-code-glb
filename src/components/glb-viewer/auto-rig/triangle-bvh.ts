/**
 * A minimal bounding-volume hierarchy over a triangle soup, for one question asked a million
 * times by the skin weights: does the straight segment a → b cross the surface?
 * Built by midpoint splits of the centroid bounds (fast to build, good enough for scanned /
 * generated meshes); queries return on the first hit.
 */
export class TriangleBVH {
  private readonly positions: Float32Array;
  private readonly index: Uint32Array;
  private readonly order: Int32Array;
  private readonly boxes: Float32Array; // per node: min xyz, max xyz
  private readonly left: Int32Array; // first child (right = left + 1), or -1 for a leaf
  private readonly start: Int32Array;
  private readonly count: Int32Array;
  private readonly stack = new Int32Array(256);

  constructor(positions: Float32Array, index: Uint32Array, leafSize = 8) {
    this.positions = positions;
    this.index = index;
    const n = index.length / 3;
    const centroids = new Float32Array(n * 3);
    for (let t = 0; t < n; t++) {
      for (let k = 0; k < 3; k++) {
        centroids[t * 3 + k] =
          (positions[index[t * 3] * 3 + k] + positions[index[t * 3 + 1] * 3 + k] + positions[index[t * 3 + 2] * 3 + k]) / 3;
      }
    }
    this.order = Int32Array.from({ length: n }, (_, i) => i);

    const maxNodes = Math.max(1, 2 * Math.ceil(n / leafSize) * 2);
    this.boxes = new Float32Array(maxNodes * 6);
    this.left = new Int32Array(maxNodes).fill(-1);
    this.start = new Int32Array(maxNodes);
    this.count = new Int32Array(maxNodes);

    let nodes = 1;
    this.start[0] = 0;
    this.count[0] = n;
    const work = [0];
    while (work.length) {
      const node = work.pop()!;
      const s = this.start[node];
      const c = this.count[node];
      this.fitBox(node, s, c);
      if (c <= leafSize || nodes + 2 > maxNodes) continue;

      // Split on the longest axis of the centroid bounds, at its midpoint.
      const cMin = [Infinity, Infinity, Infinity];
      const cMax = [-Infinity, -Infinity, -Infinity];
      for (let i = s; i < s + c; i++) {
        const t = this.order[i] * 3;
        for (let k = 0; k < 3; k++) {
          cMin[k] = Math.min(cMin[k], centroids[t + k]);
          cMax[k] = Math.max(cMax[k], centroids[t + k]);
        }
      }
      const extent = [cMax[0] - cMin[0], cMax[1] - cMin[1], cMax[2] - cMin[2]];
      const axis = extent[0] > extent[1] ? (extent[0] > extent[2] ? 0 : 2) : extent[1] > extent[2] ? 1 : 2;
      const mid = (cMin[axis] + cMax[axis]) / 2;
      let i = s;
      let j = s + c - 1;
      while (i <= j) {
        if (centroids[this.order[i] * 3 + axis] < mid) i++;
        else {
          const tmp = this.order[i];
          this.order[i] = this.order[j];
          this.order[j--] = tmp;
        }
      }
      let leftCount = i - s;
      if (leftCount === 0 || leftCount === c) leftCount = c >> 1; // all centroids equal: split anyway

      const l = nodes;
      nodes += 2;
      this.left[node] = l;
      this.start[l] = s;
      this.count[l] = leftCount;
      this.start[l + 1] = s + leftCount;
      this.count[l + 1] = c - leftCount;
      work.push(l, l + 1);
    }
  }

  private fitBox(node: number, s: number, c: number) {
    const b = node * 6;
    const { positions: p, index, order, boxes } = this;
    boxes[b] = boxes[b + 1] = boxes[b + 2] = Infinity;
    boxes[b + 3] = boxes[b + 4] = boxes[b + 5] = -Infinity;
    for (let i = s; i < s + c; i++) {
      const t = order[i] * 3;
      for (let v = 0; v < 3; v++) {
        const o = index[t + v] * 3;
        for (let k = 0; k < 3; k++) {
          const x = p[o + k];
          if (x < boxes[b + k]) boxes[b + k] = x;
          if (x > boxes[b + 3 + k]) boxes[b + 3 + k] = x;
        }
      }
    }
  }

  /** Whether the open segment a → b (ends excluded by `skip`, a fraction of its length) crosses a triangle. */
  segmentHits(ax: number, ay: number, az: number, bx: number, by: number, bz: number, skip = 1e-3): boolean {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    const { boxes, left, start, count, order, index, positions: p, stack } = this;
    let top = 0;
    stack[top++] = 0;
    while (top > 0) {
      const node = stack[--top];
      const b = node * 6;
      // Slab test against t ∈ [0, 1].
      let t0 = (boxes[b] - ax) * ix, t1 = (boxes[b + 3] - ax) * ix;
      let near = Math.min(t0, t1), far = Math.max(t0, t1);
      t0 = (boxes[b + 1] - ay) * iy;
      t1 = (boxes[b + 4] - ay) * iy;
      near = Math.max(near, Math.min(t0, t1));
      far = Math.min(far, Math.max(t0, t1));
      t0 = (boxes[b + 2] - az) * iz;
      t1 = (boxes[b + 5] - az) * iz;
      near = Math.max(near, Math.min(t0, t1));
      far = Math.min(far, Math.max(t0, t1));
      if (!(far >= near && far >= 0 && near <= 1)) continue; // (NaN-safe)

      const l = left[node];
      if (l >= 0) {
        if (top + 2 > stack.length) continue; // pathological depth: treat as no hit
        stack[top++] = l;
        stack[top++] = l + 1;
        continue;
      }
      for (let i = start[node], end = start[node] + count[node]; i < end; i++) {
        const t = order[i] * 3;
        const o0 = index[t] * 3, o1 = index[t + 1] * 3, o2 = index[t + 2] * 3;
        // Möller–Trumbore.
        const e1x = p[o1] - p[o0], e1y = p[o1 + 1] - p[o0 + 1], e1z = p[o1 + 2] - p[o0 + 2];
        const e2x = p[o2] - p[o0], e2y = p[o2 + 1] - p[o0 + 1], e2z = p[o2 + 2] - p[o0 + 2];
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-14 && det < 1e-14) continue;
        const inv = 1 / det;
        const sx = ax - p[o0], sy = ay - p[o0 + 1], sz = az - p[o0 + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const hit = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (hit > skip && hit < 1 - skip) return true;
      }
    }
    return false;
  }
}
