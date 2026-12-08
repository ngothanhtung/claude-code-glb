import { NextResponse } from "next/server";
import { listTrash, purgeTrash } from "@/lib/asset-trash";
import { isValidDocumentId } from "@/lib/firestore-rest";
import { requireSession } from "@/lib/session";

/** What is in the trash: GET → { items: TrashItem[] }, newest first. */
export async function GET() {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  try {
    return NextResponse.json({ items: await listTrash(session.token) });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}

/**
 * Delete forever, files included: DELETE ?id=<trash id> for one item, ?all=1 to empty the
 * trash → { purged, files }.
 */
export async function DELETE(request: Request) {
  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  const all = params.get("all") === "1";
  if (!all && (!id || !isValidDocumentId(id))) {
    return NextResponse.json({ error: "Pass ?id=<trash id> or ?all=1" }, { status: 400 });
  }
  try {
    return NextResponse.json(await purgeTrash(all ? "all" : [id!], session.token));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
