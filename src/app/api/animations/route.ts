import { connection, NextResponse } from "next/server";
import {
  AnimationExistsError,
  listAllAnimations,
  listAnimations,
  saveAnimationFromUrl,
  trashAnimation,
} from "@/lib/animation-library";

const DEV = process.env.NODE_ENV !== "production";

/**
 * A character's motion library (see src/lib/animation-library.ts).
 * GET ?model=<id> → { files: [{ name, url }] }.
 * GET ?all → { characters: [{ model, names }] }, every character that has animations.
 */
export async function GET(request: Request) {
  await connection(); // read the folder on every request, never at build time
  const params = new URL(request.url).searchParams;
  if (params.has("all")) return NextResponse.json({ characters: await listAllAnimations() });
  const model = params.get("model");
  if (!model) return NextResponse.json({ error: "Missing model" }, { status: 400 });
  try {
    return NextResponse.json({ files: await listAnimations(model) });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

/**
 * Add an animation to one character: POST { url, name, model, replace? }.
 * Downloads the Tripo retarget export to public/assets/models/<model>/animations/<name>.glb.
 * Development only, like model downloads (the server fetches a URL and writes into public/).
 */
export async function POST(request: Request) {
  if (!DEV) {
    return NextResponse.json({ error: "Adding animations is only available in development (npm run dev)." }, { status: 403 });
  }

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
    });
    return NextResponse.json(result);
  } catch (error) {
    const status = error instanceof AnimationExistsError ? 409 : 400;
    return NextResponse.json({ error: (error as Error).message, exists: status === 409 }, { status });
  }
}

/**
 * Remove one animation from a character: DELETE ?model=<id>&name=<name> → { trashId, name }.
 * Reversible (the file moves to .trash/, see POST /api/animations/restore). Development only.
 */
export async function DELETE(request: Request) {
  if (!DEV) {
    return NextResponse.json({ error: "Removing animations is only available in development (npm run dev)." }, { status: 403 });
  }
  const params = new URL(request.url).searchParams;
  const model = params.get("model");
  const name = params.get("name");
  if (!model || !name) return NextResponse.json({ error: "Missing model or name" }, { status: 400 });
  try {
    return NextResponse.json(await trashAnimation(model, name));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
