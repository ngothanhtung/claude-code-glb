/**
 * Write new bones into a copy of a .glb, leaving everything else byte-for-byte intact
 * (meshopt-compressed geometry, textures, materials). Bone nodes and JOINTS_0 / WEIGHTS_0 per
 * primitive are appended — new data goes at the end of the binary chunk, uncompressed
 * (12 bytes per vertex). A mesh node without a skin gets one made of the new bones (the
 * auto-rig); a node that has one gets the new bones added to the end of it (bone chains on a
 * rigged model), its existing joints keeping their indices.
 */

import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";

/** A new bone. `parent`: another new bone, an existing node of the file (by name), or null for the scene. */
export type RigBone = { name: string; parent: string | null; translation: number[]; rotation: number[] };
export type RigPrimitive = {
  node: number;
  mesh: number;
  primitive: number;
  count: number;
  /**
   * 16 floats (column-major) per joint of the node's skin once written: its existing joints
   * (if it has a skin) followed by the new bones.
   */
  inverseBindMatrices: number[];
};
/** Per vertex: 4 joint indices (u16) and 4 weights (u8, summing to 255). */
export type RigPart = { joints: Uint16Array; weights: Uint8Array };

type Gltf = {
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes: { name?: string; children?: number[]; skin?: number; mesh?: number; translation?: number[]; rotation?: number[] }[];
  meshes?: { primitives: { attributes: Record<string, number> }[] }[];
  skins?: { name?: string; joints: number[]; inverseBindMatrices?: number; skeleton?: number }[];
  accessors?: Record<string, unknown>[];
  bufferViews?: Record<string, unknown>[];
  buffers?: { byteLength: number; uri?: string }[];
};

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const pad4 = (n: number) => (n + 3) & ~3;

export async function writeRiggedGlb(
  sourcePath: string,
  targetPath: string,
  rig: { bones: RigBone[]; primitives: RigPrimitive[] },
  parts: RigPart[],
): Promise<number> {
  const file = await readFile(sourcePath);
  if (file.readUInt32LE(0) !== 0x46546c67 || file.readUInt32LE(4) !== 2) throw new Error("Not a glTF 2.0 binary");
  const jsonLength = file.readUInt32LE(12);
  if (file.readUInt32LE(16) !== JSON_CHUNK) throw new Error("Missing JSON chunk");
  const gltf = JSON.parse(file.subarray(20, 20 + jsonLength).toString("utf8")) as Gltf;

  const binStart = 20 + jsonLength;
  const hasBin = binStart + 8 <= file.length && file.readUInt32LE(binStart + 4) === BIN_CHUNK;
  const bin = hasBin ? file.subarray(binStart + 8, binStart + 8 + file.readUInt32LE(binStart)) : Buffer.alloc(0);

  gltf.buffers ??= [];
  if (gltf.buffers.length === 0) gltf.buffers.push({ byteLength: 0 });
  if (gltf.buffers[0].uri !== undefined) throw new Error("Unsupported .glb: its first buffer is an external file");
  gltf.accessors ??= [];
  gltf.bufferViews ??= [];
  gltf.skins ??= [];

  // ---- binary data, appended after the existing chunk (4-byte aligned) ----
  const chunks: Buffer[] = [bin];
  let offset = bin.length;
  const appendView = (data: Uint8Array, target?: number) => {
    const aligned = pad4(offset);
    if (aligned > offset) chunks.push(Buffer.alloc(aligned - offset));
    chunks.push(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    const view: Record<string, unknown> = { buffer: 0, byteOffset: aligned, byteLength: data.byteLength };
    if (target) view.target = target;
    offset = aligned + data.byteLength;
    return gltf.bufferViews!.push(view) - 1;
  };
  const addAccessor = (accessor: Record<string, unknown>) => gltf.accessors!.push(accessor) - 1;

  // ---- bones ----
  const boneIndex = new Map<string, number>();
  // Existing parents by name, skin joints first (a file can repeat names on plain nodes).
  const existing = new Map<string, number>();
  for (const skin of gltf.skins) for (const j of skin.joints) if (gltf.nodes[j]?.name) existing.set(gltf.nodes[j].name!, j);
  gltf.nodes.forEach((node, i) => node.name && !existing.has(node.name) && existing.set(node.name, i));
  for (const bone of rig.bones) {
    if (existing.has(bone.name)) throw new Error(`The model already has a node named ${bone.name}`);
    if (bone.translation.length !== 3 || bone.rotation.length !== 4) throw new Error(`Bad transform for bone ${bone.name}`);
    boneIndex.set(bone.name, gltf.nodes.push({ name: bone.name, translation: bone.translation, rotation: bone.rotation }) - 1);
  }
  const roots: number[] = [];
  for (const bone of rig.bones) {
    const index = boneIndex.get(bone.name)!;
    if (bone.parent === null) roots.push(index);
    else {
      const parent = gltf.nodes[boneIndex.get(bone.parent) ?? existing.get(bone.parent) ?? -1];
      if (!parent) throw new Error(`Unknown parent bone ${bone.parent}`);
      (parent.children ??= []).push(index);
    }
  }
  const scene = gltf.scenes?.[gltf.scene ?? 0];
  if (!scene) throw new Error("The .glb has no scene");
  (scene.nodes ??= []).push(...roots);
  const joints = rig.bones.map((b) => boneIndex.get(b.name)!);

  // ---- skins: extend the node's own, or one of the new bones per mesh node ----
  const jointCount = new Map<number, number>(); // per node, once its skin is written
  const extended = new Set<number>();
  rig.primitives.forEach((p) => {
    if (jointCount.has(p.node)) return;
    const node = gltf.nodes[p.node];
    if (!node || node.mesh !== p.mesh) throw new Error(`Node ${p.node} doesn't hold mesh ${p.mesh}`);
    const ibm = () => {
      const view = appendView(new Uint8Array(Float32Array.from(p.inverseBindMatrices).buffer));
      return addAccessor({ bufferView: view, componentType: 5126, count: p.inverseBindMatrices.length / 16, type: "MAT4" });
    };
    const own = node.skin !== undefined ? gltf.skins![node.skin] : undefined;
    if (own) {
      // Shared skins are extended once (their inverse bind matrices are shared too).
      if (!extended.has(node.skin!)) {
        own.joints = [...own.joints, ...joints];
        if (p.inverseBindMatrices.length !== own.joints.length * 16) throw new Error("Wrong number of inverse bind matrices");
        own.inverseBindMatrices = ibm();
        extended.add(node.skin!);
      }
      jointCount.set(p.node, own.joints.length);
    } else {
      if (p.inverseBindMatrices.length !== joints.length * 16) throw new Error("Wrong number of inverse bind matrices");
      node.skin = gltf.skins!.push({ name: "Studio3DR", joints, inverseBindMatrices: ibm(), skeleton: roots[0] }) - 1;
      jointCount.set(p.node, joints.length);
    }
  });

  // ---- joints + weights per primitive ----
  rig.primitives.forEach((p, i) => {
    const primitive = gltf.meshes?.[p.mesh]?.primitives[p.primitive];
    if (!primitive) throw new Error(`Unknown primitive ${p.mesh}/${p.primitive}`);
    const vertices = gltf.accessors![primitive.attributes.POSITION]?.count;
    const part = parts[i];
    if (vertices !== p.count || part?.joints.length !== p.count * 4 || part.weights.length !== p.count * 4) {
      throw new Error(`Skin data doesn't match mesh ${p.mesh}/${p.primitive}`);
    }
    const count = jointCount.get(p.node)!;
    if (part.joints.some((j) => j >= count)) throw new Error("Joint index out of range");
    primitive.attributes.JOINTS_0 = addAccessor({
      bufferView: appendView(new Uint8Array(part.joints.buffer, part.joints.byteOffset, part.joints.byteLength), 34962),
      componentType: 5123,
      count: p.count,
      type: "VEC4",
    });
    primitive.attributes.WEIGHTS_0 = addAccessor({
      bufferView: appendView(part.weights, 34962),
      componentType: 5121,
      normalized: true,
      count: p.count,
      type: "VEC4",
    });
  });

  const binLength = pad4(offset);
  if (binLength > offset) chunks.push(Buffer.alloc(binLength - offset));
  gltf.buffers[0].byteLength = binLength;

  // ---- reassemble ----
  let json = Buffer.from(JSON.stringify(gltf), "utf8");
  if (json.length % 4) json = Buffer.concat([json, Buffer.alloc(4 - (json.length % 4), 0x20)]);
  const header = Buffer.alloc(12);
  const total = 12 + 8 + json.length + 8 + binLength;
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(json.length, 0);
  jsonHeader.writeUInt32LE(JSON_CHUNK, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binLength, 0);
  binHeader.writeUInt32LE(BIN_CHUNK, 4);

  const temp = `${targetPath}.${randomUUID().slice(0, 8)}.part`;
  try {
    await writeFile(temp, Buffer.concat([header, jsonHeader, json, binHeader, ...chunks]));
    await rename(temp, targetPath);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  return total;
}
