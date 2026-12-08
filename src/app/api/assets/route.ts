import path from "node:path";
import { connection, NextResponse } from "next/server";
import { ANIMATIONS_DIR } from "@/lib/animation-library";
import { reorderManifest } from "@/lib/asset-manifest";
import { trashAsset } from "@/lib/asset-trash";
import { downloadGlb, listGlbAssets } from "@/lib/glb-assets";

const ASSETS_DIR = path.join(process.cwd(), "public", "assets");
const DEV = process.env.NODE_ENV !== "production";

/**
 * List .glb files in public/assets, in data.json order.
 * In development the manifest is also brought in sync with the folder (new / deleted files).
 */
export async function GET() {
  await connection(); // read the folder on every request, never at build time
  return NextResponse.json(await listGlbAssets(ASSETS_DIR, { persist: DEV }));
}

/** Save a new gallery order: PUT { order: ["a.glb", "b.glb", ...] } → rewrites data.json. Dev only. */
export async function PUT(request: Request) {
  if (!DEV) {
    return NextResponse.json({ error: "Reordering is only available in development (npm run dev)." }, { status: 403 });
  }

  let body: { order?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const order = body.order;
  if (!Array.isArray(order) || !order.every((n): n is string => typeof n === "string")) {
    return NextResponse.json({ error: "Body must be { order: string[] }" }, { status: 400 });
  }

  try {
    await reorderManifest(ASSETS_DIR, order);
    return NextResponse.json(await listGlbAssets(ASSETS_DIR, { persist: true }));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

/**
 * Download a .glb from a URL into public/assets.
 * Development only: the server fetches arbitrary URLs and writes to disk, and files added to
 * public/ after `next build` are not served in production anyway.
 */
export async function POST(request: Request) {
  if (!DEV) {
    return NextResponse.json({ error: "Downloading is only available in development (npm run dev)." }, { status: 403 });
  }

  let body: { url?: unknown; name?: unknown; force?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (typeof body.url !== "string" || !body.url.trim()) {
    return NextResponse.json({ error: "Missing url" }, { status: 400 });
  }

  try {
    const result = await downloadGlb(body.url, {
      outDir: ASSETS_DIR,
      name: typeof body.name === "string" && body.name.trim() ? body.name : null,
      force: body.force === true,
    });
    return NextResponse.json({
      fileName: result.fileName,
      skipped: result.skipped,
      reason: result.reason ?? null,
      info: result.info,
    });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

/**
 * Delete a model: DELETE /api/assets?name=<model.glb>. Reversible — the model, its thumbnail
 * and its own animations move to .trash/ (see asset-trash.ts) → { trashId } for
 * POST /api/assets/restore. Development only.
 */
export async function DELETE(request: Request) {
  if (!DEV) {
    return NextResponse.json({ error: "Deleting is only available in development (npm run dev)." }, { status: 403 });
  }
  const name = new URL(request.url).searchParams.get("name");
  if (!name) return NextResponse.json({ error: "Missing name" }, { status: 400 });
  try {
    return NextResponse.json(await trashAsset(ASSETS_DIR, ANIMATIONS_DIR, name));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
