import { connection, NextResponse } from "next/server";
import {
  AnimationExistsError,
  listAllAnimations,
  listAnimations,
  saveAnimationFromUrl,
  trashAnimation,
} from "@/lib/animation-library";
import { requireEditor, requireSession } from "@/lib/session";

/**
 * A character's motion library (see src/lib/animation-library.ts).
 * GET ?model=<id> → { files: [{ name, url }] }.
 * GET ?all → { characters: [{ model, names }] }, every character that has animations.
 */
export async function GET(request: Request) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  await connection(); // read the folder on every request, never at build time
  const params = new URL(request.url).searchParams;
  if (params.has("all")) return NextResponse.json({ characters: await listAllAnimations(session.token) });
  const model = params.get("model");
  if (!model) return NextResponse.json({ error: "Missing model" }, { status: 400 });
  try {
    return NextResponse.json({ files: await listAnimations(model, session.token) });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

/**
 * Add an animation to one character: POST { url, name, model, replace? }.
 * Downloads the Tripo retarget export, checks it and stores it as
 * assets/models/<model>/animations/<name>.glb in Storage.
 */
export async function POST(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;

  let body: { url?: unknown; name?: unknown; model?: unknown; replace?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (typeof body.url !== "string" || !body.url.trim()) return NextResponse.json({ error: "Missing url" }, { status: 400 });
  if (typeof body.name !== "string") return NextResponse.json({ error: "Missing name" }, { status: 400 });
  if (typeof body.model !== "string") return NextResponse.json({ error: "Missing model" }, { status: 400 });

  try {
    const result = await saveAnimationFromUrl({
      url: body.url,
      name: body.name,
      modelId: body.model,
      replace: body.replace === true,
      idToken: session.token,
    });
    return NextResponse.json(result);
  } catch (error) {
    const status = error instanceof AnimationExistsError ? 409 : 400;
    return NextResponse.json({ error: (error as Error).message, exists: status === 409 }, { status });
  }
}

/**
 * Remove one animation from a character: DELETE ?model=<id>&name=<name> → { trashId, name }.
 * Reversible (the record moves to the trash, see POST /api/animations/restore).
 */
export async function DELETE(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;
  const params = new URL(request.url).searchParams;
  const model = params.get("model");
  const name = params.get("name");
  if (!model || !name) return NextResponse.json({ error: "Missing model or name" }, { status: 400 });
  try {
    return NextResponse.json(await trashAnimation(model, name, session.token));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
