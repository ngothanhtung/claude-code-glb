import { connection, NextResponse } from "next/server";
import { readModelLook, saveModelLook } from "@/lib/model-settings";
import { requireEditor, requireSession } from "@/lib/session";

/**
 * A model's saved look (src/lib/model-settings.ts).
 * GET ?model=<id>                                   → { look: { settings, background, camera, updatedAt } | null }
 * PUT ?model=<id> { settings?, background?, camera? } → { look }   (editors)
 */
export async function GET(request: Request) {
  await connection(); // read on every request, never at build time
  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const model = new URL(request.url).searchParams.get("model");
  if (!model) return NextResponse.json({ error: "Missing model" }, { status: 400 });
  try {
    return NextResponse.json({ look: await readModelLook(model, session.token) });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

export async function PUT(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;
  const model = new URL(request.url).searchParams.get("model");
  if (!model) return NextResponse.json({ error: "Missing model" }, { status: 400 });
  const body = (await request.json().catch(() => null)) as { settings?: unknown; background?: unknown; camera?: unknown } | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  try {
    const look = await saveModelLook(model, body, session.email ?? session.uid, session.token);
    return NextResponse.json({ look });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
