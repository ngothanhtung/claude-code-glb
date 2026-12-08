import { NextResponse } from "next/server";
import { restoreAnimation } from "@/lib/animation-library";

/** Undo removing an animation: POST { trashId } → { model, name }. Development only. */
export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Restoring is only available in development (npm run dev)." }, { status: 403 });
  }
  let body: { trashId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (typeof body.trashId !== "string") return NextResponse.json({ error: "Missing trashId" }, { status: 400 });
  try {
    return NextResponse.json(await restoreAnimation(body.trashId));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
