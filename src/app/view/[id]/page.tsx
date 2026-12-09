import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { SharedFallback, SharedPage } from "@/components/glb-viewer/shared-page";
import { getSharedModel } from "@/lib/shared-model";

export async function generateMetadata({ params }: PageProps<"/view/[id]">): Promise<Metadata> {
  const { id } = await params;
  return { title: `${id} · Studio 3DR`, robots: { index: false } };
}

/**
 * `/view/<model id>[?v=<camera>]` — a view-only share link, open to anyone (signed in or not;
 * see src/proxy.ts). Outside the app's layout: no sidebar, no library.
 */
export default function Page({ params, searchParams }: PageProps<"/view/[id]">) {
  return (
    <Suspense fallback={<SharedFallback />}>
      <Shared params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Shared({ params, searchParams }: Pick<PageProps<"/view/[id]">, "params" | "searchParams">) {
  await connection(); // per request: read with a fresh guest session
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const model = await getSharedModel(id);
  if (!model) notFound();
  const v = query.v;
  return <SharedPage model={model} view={typeof v === "string" ? v : null} />;
}
