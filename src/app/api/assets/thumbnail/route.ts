import { NextResponse } from "next/server";
import { saveThumbnail } from "@/lib/glb-assets";
import { requireSession } from "@/lib/session";

/**
 * Save a browser-rendered thumbnail: POST /api/assets/thumbnail?name=<model.glb>, body = WebP/PNG
 * bytes → { name, thumbnailUrl, thumbnailVersion }.
 */
export async function POST(request: Request) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;

  const name = new URL(request.url).searchParams.get("name");
  if (!name) return NextResponse.json({ error: "Missing name" }, { status: 400 });

  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    const { url, version } = await saveThumbnail(name, bytes, session.token);
    return NextResponse.json({ name, thumbnailUrl: url, thumbnailVersion: version });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
