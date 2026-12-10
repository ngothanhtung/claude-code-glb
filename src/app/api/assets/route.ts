import { connection, NextResponse } from "next/server";
import { reorderManifest } from "@/lib/asset-manifest";
import { trashAsset } from "@/lib/asset-trash";
import { addDownloadLog } from "@/lib/download-log";
import { formatBytes } from "@/lib/format";
import { downloadGlb, listGlbAssets, listGlbAssetsPage, MAX_PAGE_SIZE } from "@/lib/glb-assets";
import { modelsStore } from "@/lib/manifest-store";
import { requireEditor, requireSession } from "@/lib/session";

/**
 * The model library (Firestore "models", files in Storage), in gallery order.
 * - GET /api/assets?page=N&pageSize=M → one page: { assets, total, page, pageSize, manifestError }
 *   (only that page is read; a page past the end returns the last one).
 * - GET /api/assets → every model: { assets, manifestError } (e.g. to reorder them all).
 */
export async function GET(request: Request) {
  await connection(); // read on every request, never at build time
  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const store = modelsStore(session.token);

  const params = new URL(request.url).searchParams;
  if (!params.has("page") && !params.has("pageSize")) return NextResponse.json(await listGlbAssets(store));
  const page = Number(params.get("page") ?? 1);
  const pageSize = Number(params.get("pageSize") ?? MAX_PAGE_SIZE);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    return NextResponse.json(
      { error: `page must be an integer ≥ 1 and pageSize an integer from 1 to ${MAX_PAGE_SIZE}` },
      { status: 400 },
    );
  }
  return NextResponse.json(await listGlbAssetsPage(store, page, pageSize));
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

/**
 * Download a .glb from a URL into the library (checked, then uploaded to Storage), recorded in
 * the download log → { fileName, skipped, reason, info, url, logId }.
 */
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

  const url = body.url.trim();
  const started = performance.now();
  // The log must never fail a download: a write error only loses the entry.
  const log = (entry: Parameters<typeof addDownloadLog>[0]) =>
    addDownloadLog(entry, session.token).catch((error: Error) => {
      console.warn("Download log:", error.message);
      return null;
    });

  try {
    const result = await downloadGlb(url, {
      name: typeof body.name === "string" && body.name.trim() ? body.name : null,
      force: body.force === true,
      idToken: session.token,
      store: modelsStore(session.token),
    });
    const logId = await log({
      url,
      status: result.skipped ? "exists" : "saved",
      fileName: result.fileName,
      detail: result.skipped
        ? result.reason === "in-progress"
          ? "Already being downloaded"
          : "Already in the library"
        : result.info && `${formatBytes(result.info.size)} · ${result.info.generator}`,
      ms: Math.round(performance.now() - started),
      by: session.email,
      // A saved model gets its thumbnail rendered next by the page that downloaded it.
      thumb: result.skipped ? null : "rendering",
    });
    return NextResponse.json({
      fileName: result.fileName,
      skipped: result.skipped,
      reason: result.reason ?? null,
      info: result.info,
      url: result.url ?? null,
      logId,
    });
  } catch (error) {
    const message = (error as Error).message;
    await log({ url, status: "failed", fileName: null, detail: message, ms: Math.round(performance.now() - started), by: session.email, thumb: null });
    return NextResponse.json({ error: message }, { status: 400 });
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
