import { connection, NextResponse } from "next/server";
import { listBackgrounds } from "@/lib/backgrounds";
import { backgroundsStore } from "@/lib/manifest-store";
import { requireSession } from "@/lib/session";

/**
 * Preset backgrounds (Storage assets/backgrounds/, ordered and named in Firestore
 * "backgrounds"). The stored list is also brought in sync with the Storage folder (not by
 * guests, who may only read).
 */
export async function GET() {
  await connection(); // read on every request, never at build time
  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  return NextResponse.json(await listBackgrounds(backgroundsStore(session.token), session.token, { persist: !session.guest }));
}
