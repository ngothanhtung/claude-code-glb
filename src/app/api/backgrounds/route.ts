import { connection, NextResponse } from "next/server";
import {
  addBackground,
  assertScope,
  backgroundsFolder,
  deleteBackground,
  listBackgrounds,
  listModelBackgrounds,
  renameBackground,
  reorderBackgrounds,
  type BackgroundScope,
} from "@/lib/backgrounds";
import { backgroundsStore } from "@/lib/manifest-store";
import { requireEditor, requireSession } from "@/lib/session";

/**
 * Background images (see src/lib/backgrounds.ts): the shared ones, or with `model=<id>` that
 * model's own.
 *
 * GET  [?model]               → { items, manifestError } (the list is also brought in sync
 *                               with its Storage folder — not by guests, who may only read)
 * GET  ?all                   → { models: [{ model, items }] }, every model's own backgrounds
 * POST multipart file [name] [model]          → { item }   upload (put first)
 * PATCH { file, name, model? }                → { item }   rename
 * PUT   { order: [file…], model? }            → { ok }     reorder
 * DELETE ?file [&model]                       → { ok }     delete the image for good
 */
export async function GET(request: Request) {
  await connection(); // read on every request, never at build time
  const session = await requireSession();
  if (session instanceof NextResponse) return session;
  const params = new URL(request.url).searchParams;
  try {
    if (params.has("all")) return NextResponse.json({ models: await listModelBackgrounds(session.token) });
    const scope: BackgroundScope = { model: params.get("model") || null };
    await assertScope(scope, session.token);
    return NextResponse.json(
      await listBackgrounds(backgroundsStore(session.token, scope), backgroundsFolder(scope), session.token, {
        persist: !session.guest,
      }),
    );
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }
  const file = form.get("file");
  const name = form.get("name");
  const model = form.get("model");
  if (!(file instanceof File)) return NextResponse.json({ error: "Missing file" }, { status: 400 });
  const scope: BackgroundScope = { model: typeof model === "string" && model ? model : null };
  try {
    const item = await addBackground(
      backgroundsStore(session.token, scope),
      scope,
      { data: new Uint8Array(await file.arrayBuffer()), fileName: file.name, name: typeof name === "string" ? name : undefined },
      session.token,
    );
    return NextResponse.json({ item });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
}

const scopeOf = (model: unknown): BackgroundScope => ({ model: typeof model === "string" && model ? model : null });

export async function PATCH(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;
  const body = await jsonBody(request);
  if (typeof body?.file !== "string" || typeof body.name !== "string") {
    return NextResponse.json({ error: "Missing file or name" }, { status: 400 });
  }
  const scope = scopeOf(body.model);
  try {
    const item = await renameBackground(backgroundsStore(session.token, scope), scope, body.file, body.name, session.token);
    return NextResponse.json({ item });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

export async function PUT(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;
  const body = await jsonBody(request);
  const order = body?.order;
  if (!Array.isArray(order) || !order.every((f): f is string => typeof f === "string")) {
    return NextResponse.json({ error: "Missing order" }, { status: 400 });
  }
  const scope = scopeOf(body?.model);
  try {
    await reorderBackgrounds(backgroundsStore(session.token, scope), scope, order, session.token);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const session = await requireEditor();
  if (session instanceof NextResponse) return session;
  const params = new URL(request.url).searchParams;
  const file = params.get("file");
  if (!file) return NextResponse.json({ error: "Missing file" }, { status: 400 });
  const scope = scopeOf(params.get("model"));
  try {
    await deleteBackground(backgroundsStore(session.token, scope), scope, file, session.token);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
