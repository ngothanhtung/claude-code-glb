import { connection, NextResponse } from "next/server";
import { clearDownloadLog, deleteDownloadLog, listDownloadLog, updateDownloadLogThumb } from "@/lib/download-log";
import { isValidDocumentId } from "@/lib/firestore-rest";
import { requireEditor } from "@/lib/session";

/** The download log (Firestore "logs"), editors only. GET → { entries } newest first. */
export async function GET() {
  await connection(); // read on every request, never at build time
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;
  try {
    return NextResponse.json({ entries: await listDownloadLog(session.token) });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}

/** The thumbnail could not be made: PATCH ?id=<entry> { thumb: "failed" }. */
export async function PATCH(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !isValidDocumentId(id)) return NextResponse.json({ error: "Pass ?id=<log entry>" }, { status: 400 });
  const body = (await request.json().catch(() => null)) as { thumb?: unknown } | null;
  if (body?.thumb !== "failed") return NextResponse.json({ error: 'Only { thumb: "failed" } can be set' }, { status: 400 });
  try {
    await updateDownloadLogThumb(id, { thumb: "failed" }, session.token);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

/** Clear the log: DELETE → { cleared }; one entry: DELETE ?id=<entry>. */
export async function DELETE(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;
  const id = new URL(request.url).searchParams.get("id");
  if (id !== null && !isValidDocumentId(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  try {
    if (id) {
      await deleteDownloadLog(id, session.token);
      return NextResponse.json({ cleared: 1 });
    }
    return NextResponse.json({ cleared: await clearDownloadLog(session.token) });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
