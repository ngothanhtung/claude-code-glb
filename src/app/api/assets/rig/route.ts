import { mkdir, stat } from "node:fs/promises";
import { NextResponse } from "next/server";
import { copyAnimations } from "@/lib/animation-library";
import { upsertManifestEntry } from "@/lib/asset-manifest";
import { assetNameFromId, modelFolderLabel } from "@/lib/asset-paths";
import { MODELS_DIR, modelPaths } from "@/lib/glb-assets";
import { writeRiggedGlb, type RigBone, type RigPart, type RigPrimitive } from "@/lib/glb-rig";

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
 * public/assets/models/<id>/<id>.glb with id <model>_autorig or <model>_bones (409 if it exists, unless `replace`;
 * re-saving a `_bones` model writes over it), lists it in data.json and copies the chosen
 * character's animations to it. Development only.
 */
export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Saving rigs is only available in development (npm run dev)." }, { status: 403 });
  }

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
  const source = modelPaths(MODELS_DIR, assetNameFromId(meta.model)).model;
  const kindName = meta.kind ?? "autorig";
  const kind = Object.hasOwn(KINDS, kindName) ? KINDS[kindName] : null;
  if (!kind) return NextResponse.json({ error: "Invalid kind" }, { status: 400 });
  const id = meta.model.endsWith(kind.suffix) ? meta.model : `${meta.model}${kind.suffix}`;
  const name = assetNameFromId(id);
  const targetPaths = modelPaths(MODELS_DIR, name);
  const target = targetPaths.model;

  if (!(await stat(source).catch(() => null))?.isFile()) {
    return NextResponse.json({ error: `No model "${meta.model}" in ${modelFolderLabel(meta.model)}` }, { status: 404 });
  }
  if (!meta.replace && (await stat(target).catch(() => null))) {
    return NextResponse.json({ error: `${name} already exists`, exists: true }, { status: 409 });
  }

  try {
    await mkdir(targetPaths.folder, { recursive: true });
    const size = await writeRiggedGlb(source, target, meta, parts);
    await upsertManifestEntry(MODELS_DIR, { name, size, added: new Date().toISOString(), generator: kind.generator }).catch(
      () => {}, // a broken data.json must not lose the file; the next listing reports it
    );
    const animations =
      meta.animationsFrom && meta.animationsFrom !== id
        ? await copyAnimations(meta.animationsFrom, id).catch(() => ({ copied: [], skipped: [] }))
        : { copied: [], skipped: [] };
    return NextResponse.json({ id, name, size, animations: animations.copied });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
