import { NextResponse } from "next/server";
import { AnimationExistsError, saveAnimationFile } from "@/lib/animation-library";
import { requireSession } from "@/lib/session";

/**
 * Save an animation made in the viewer (a recorded bone-chain motion) to a character:
 * multipart POST with `model`, `name`, `file` (.glb) and optional `replace=1`.
 * Stores assets/models/<model>/animations/<name>.glb in Storage.
 */
export async function POST(request: Request) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  let model: unknown, name: unknown, file: unknown, replace: unknown;
  try {
    const form = await request.formData();
    [model, name, file, replace] = ["model", "name", "file", "replace"].map((k) => form.get(k));
  } catch {
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }
  if (typeof model !== "string" || typeof name !== "string" || !(file instanceof Blob)) {
    return NextResponse.json({ error: "Missing model, name or file" }, { status: 400 });
  }
  try {
    const result = await saveAnimationFile({
      modelId: model,
      name,
      data: new Uint8Array(await file.arrayBuffer()),
      replace: replace === "1",
      idToken: session.token,
    });
    return NextResponse.json(result);
  } catch (error) {
    const status = error instanceof AnimationExistsError ? 409 : 400;
    return NextResponse.json({ error: (error as Error).message, exists: status === 409 }, { status });
  }
}
