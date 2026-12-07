import path from "node:path";
import { connection, NextResponse } from "next/server";
import { downloadGlb, listGlbAssets } from "@/lib/glb-assets";

const ASSETS_DIR = path.join(process.cwd(), "public", "assets");

/** List .glb files in public/assets (newest first). */
export async function GET() {
  await connection(); // read the folder on every request, never at build time
  return NextResponse.json({ assets: await listGlbAssets(ASSETS_DIR) });
}

/**
 * Download a .glb from a URL into public/assets.
 * Development only: the server fetches arbitrary URLs and writes to disk, and files added to
 * public/ after `next build` are not served in production anyway.
 */
export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") {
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
    return NextResponse.json({ fileName: result.fileName, skipped: result.skipped, info: result.info });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
