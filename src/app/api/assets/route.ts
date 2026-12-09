import { connection, NextResponse } from "next/server";
import { reorderManifest } from "@/lib/asset-manifest";
import { trashAsset } from "@/lib/asset-trash";
import { downloadGlb, listGlbAssets } from "@/lib/glb-assets";
import { modelsStore } from "@/lib/manifest-store";
import { requireEditor, requireSession } from "@/lib/session";

/** The model library (Firestore "models", files in Storage), in gallery order. */
export async function GET() {
  await connection(); // read on every request, never at build time
  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  return NextResponse.json(await listGlbAssets(modelsStore(session.token)));
}

/** Save a new gallery order: PUT { order: ["a.glb", "b.glb", ...] }. */
export async function PUT(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;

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
    const store = modelsStore(session.token);
    await reorderManifest(store, order);
    return NextResponse.json(await listGlbAssets(store));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

/** Download a .glb from a URL into the library (checked, then uploaded to Storage). */
export async function POST(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;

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
      name: typeof body.name === "string" && body.name.trim() ? body.name : null,
      force: body.force === true,
      idToken: session.token,
      store: modelsStore(session.token),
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
 * Delete a model: DELETE /api/assets?name=<model.glb>. Reversible — its record moves to the
 * trash (see asset-trash.ts) → { trashId } for POST /api/assets/restore.
 */
export async function DELETE(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;
  const name = new URL(request.url).searchParams.get("name");
  if (!name) return NextResponse.json({ error: "Missing name" }, { status: 400 });
  try {
    return NextResponse.json(await trashAsset(modelsStore(session.token), name, session.token));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
