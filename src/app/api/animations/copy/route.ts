import { NextResponse } from "next/server";
import { copyAnimations } from "@/lib/animation-library";

/**
 * Copy every animation of one character to another: POST { from, to } → { copied, skipped }.
 * Names the target already has are skipped. Development only (writes into public/).
 */
export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Copying animations is only available in development (npm run dev)." }, { status: 403 });
  }
  let body: { from?: unknown; to?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (typeof body.from !== "string" || typeof body.to !== "string") {
    return NextResponse.json({ error: "Missing from / to" }, { status: 400 });
  }
  try {
    return NextResponse.json(await copyAnimations(body.from, body.to));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
