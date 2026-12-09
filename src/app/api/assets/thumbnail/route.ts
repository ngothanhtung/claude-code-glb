import { NextResponse } from "next/server";
import { updateDownloadLogThumb } from "@/lib/download-log";
import { isValidDocumentId } from "@/lib/firestore-rest";
import { saveThumbnail } from "@/lib/glb-assets";
import { requireEditor } from "@/lib/session";

/**
 * Save a browser-rendered thumbnail: POST /api/assets/thumbnail?name=<model.glb>, body = WebP/PNG
 * bytes → { name, thumbnailUrl, thumbnailVersion }. With &log=<download log entry>, the entry
 * gets the thumbnail too.
 */
export async function POST(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;

  const params = new URL(request.url).searchParams;
  const name = params.get("name");
  const logId = params.get("log");
  if (!name) return NextResponse.json({ error: "Missing name" }, { status: 400 });

  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    const { url, version } = await saveThumbnail(name, bytes, session.token);
    if (logId && isValidDocumentId(logId)) {
      await updateDownloadLogThumb(logId, { thumb: "ready", thumbnailUrl: `${url}&v=${version}` }, session.token).catch(
        (error: Error) => console.warn("Download log:", error.message),
      );
    }
    return NextResponse.json({ name, thumbnailUrl: url, thumbnailVersion: version });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
