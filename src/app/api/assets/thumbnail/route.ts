import { NextResponse } from "next/server";
import { MODELS_DIR, saveThumbnail } from "@/lib/glb-assets";

/**
 * Save a browser-rendered thumbnail: POST /api/assets/thumbnail?name=<model.glb>, body = WebP/PNG bytes.
 * Development only, for the same reason as downloads: public/ is read-only once deployed.
 */
export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Saving thumbnails is only available in development." }, { status: 403 });
  }

  const name = new URL(request.url).searchParams.get("name");
  if (!name) return NextResponse.json({ error: "Missing name" }, { status: 400 });

  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    const version = await saveThumbnail(MODELS_DIR, name, bytes);
    return NextResponse.json({ name, thumbnailVersion: version });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
