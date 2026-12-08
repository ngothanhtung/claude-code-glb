import { NextResponse } from "next/server";
import { AnimationExistsError, saveAnimationFile } from "@/lib/animation-library";

/**
 * Save an animation made in the viewer (a recorded bone-chain motion) to a character:
 * multipart POST with `model`, `name`, `file` (.glb) and optional `replace=1`.
 * Writes public/assets/models/<model>/animations/<name>.glb. Development only.
 */
export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Saving animations is only available in development (npm run dev)." }, { status: 403 });
  }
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
    });
    return NextResponse.json(result);
  } catch (error) {
    const status = error instanceof AnimationExistsError ? 409 : 400;
    return NextResponse.json({ error: (error as Error).message, exists: status === 409 }, { status });
  }
}
