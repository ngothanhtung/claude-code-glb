import { NextResponse } from "next/server";
import { restoreAsset } from "@/lib/asset-trash";
import { modelsStore } from "@/lib/manifest-store";
import { requireSession } from "@/lib/session";

/** Undo a delete: POST { trashId } → { name }. */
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
    return NextResponse.json(await restoreAsset(modelsStore(session.token), body.trashId, session.token));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
