import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import { copyAnimations } from "@/lib/animation-library";
import { upsertManifestEntry } from "@/lib/asset-manifest";
import { assetId, assetNameFromId, storagePaths } from "@/lib/asset-paths";
import { downloadObject, uploadObject } from "@/lib/firebase-storage";
import { getGlbAsset } from "@/lib/glb-assets";
import { writeRiggedGlb, type RigBone, type RigPart, type RigPrimitive } from "@/lib/glb-rig";
import { modelsStore } from "@/lib/manifest-store";
import { requireSession } from "@/lib/session";

/** What was added: a whole skeleton (auto-rig) or bone chains (on any model). */
const KINDS = {
  autorig: { suffix: "_autorig", generator: "Studio 3DR auto-rig" },
  bones: { suffix: "_bones", generator: "Studio 3DR bone chains" },
} as const;

type Meta = {
  /** Asset id of the model that was rigged. */
  model: string;
  kind?: keyof typeof KINDS;
  bones: RigBone[];
  primitives: RigPrimitive[];
  replace?: boolean;
  /** Character whose animations the new one starts with. */
  animationsFrom?: string | null;
};

/**
 * Save new bones as a new library model: multipart POST with `meta` (JSON) and, per
 * primitive i, `joints{i}` (4 × u16 per vertex) / `weights{i}` (4 × u8). Writes
 * assets/models/<id>/<id>.glb in Storage, id <model>_autorig or <model>_bones (409 if it exists, unless `replace`;
 * re-saving a `_bones` model writes over it), lists it in the gallery and copies the chosen
 * character's animations to it.
 */
export async function POST(request: Request) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;

  let meta: Meta;
  let parts: RigPart[];
  try {
    const form = await request.formData();
    meta = JSON.parse(String(form.get("meta")));
    parts = await Promise.all(
      meta.primitives.map(async (_, i) => {
        const joints = form.get(`joints${i}`);
        const weights = form.get(`weights${i}`);
        if (!(joints instanceof Blob) || !(weights instanceof Blob)) throw new Error(`Missing skin data for part ${i}`);
        return {
          joints: new Uint16Array(await joints.arrayBuffer()),
          weights: new Uint8Array(await weights.arrayBuffer()),
        };
      }),
    );
  } catch (error) {
    return NextResponse.json({ error: `Invalid request: ${(error as Error).message}` }, { status: 400 });
  }

  if (typeof meta.model !== "string" || !/^[A-Za-z0-9._-]+$/.test(meta.model) || meta.model.startsWith(".")) {
    return NextResponse.json({ error: "Invalid model id" }, { status: 400 });
  }
  const kindName = meta.kind ?? "autorig";
  const kind = Object.hasOwn(KINDS, kindName) ? KINDS[kindName] : null;
  if (!kind) return NextResponse.json({ error: "Invalid kind" }, { status: 400 });
  const id = meta.model.endsWith(kind.suffix) ? meta.model : `${meta.model}${kind.suffix}`;
  const name = assetNameFromId(id);
  const sourceAsset = await getGlbAsset(meta.model, session.token);
  if (!sourceAsset) {
    return NextResponse.json({ error: `No model "${meta.model}" in the library` }, { status: 404 });
  }
  if (!meta.replace && (await getGlbAsset(assetId(name), session.token))) {
    return NextResponse.json({ error: `${name} already exists`, exists: true }, { status: 409 });
  }

  // The writer works on files: the source comes down from Storage, the result goes back up.
  const work = path.join(tmpdir(), `studio3dr-rig-${randomUUID()}`);
  const source = `${work}-source.glb`;
  const target = `${work}-target.glb`;
  try {
    await writeFile(source, await downloadObject(storagePaths(sourceAsset.name).model, session.token));
    await writeRiggedGlb(source, target, meta, parts);
    const object = await uploadObject(storagePaths(name).model, await openAsBlob(target), "model/gltf-binary", session.token);
    await upsertManifestEntry(modelsStore(session.token), {
      name,
      size: object.size,
      added: new Date().toISOString(),
      modified: object.updated,
      url: object.url,
      generator: kind.generator,
      thumbnail: null,
    });
    const animations =
      meta.animationsFrom && meta.animationsFrom !== id
        ? await copyAnimations(meta.animationsFrom, id, session.token).catch(() => ({ copied: [], skipped: [] }))
        : { copied: [], skipped: [] };
    return NextResponse.json({ id, name, size: object.size, animations: animations.copied });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  } finally {
    await Promise.all([rm(source, { force: true }), rm(target, { force: true })]);
  }
}
