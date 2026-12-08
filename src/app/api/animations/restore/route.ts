import { NextResponse } from "next/server";
import { restoreAnimation } from "@/lib/animation-library";
import { requireSession } from "@/lib/session";

/** Undo removing an animation: POST { trashId } → { model, name }. */
export async function POST(request: Request) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  let body: { trashId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (typeof body.trashId !== "string") return NextResponse.json({ error: "Missing trashId" }, { status: 400 });
  try {
    return NextResponse.json(await restoreAnimation(body.trashId, session.token));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
