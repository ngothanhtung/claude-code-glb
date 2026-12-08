import { connection, NextResponse } from "next/server";
import { listBackgrounds } from "@/lib/backgrounds";

/**
 * Preset backgrounds from public/assets/backgrounds, in backgrounds.json order.
 * In development the JSON is also created / brought in sync with the folder.
 */
export async function GET() {
  await connection(); // read the folder on every request, never at build time
  return NextResponse.json(await listBackgrounds({ persist: process.env.NODE_ENV !== "production" }));
}
