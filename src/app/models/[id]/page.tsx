import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ModelPage } from "@/components/glb-viewer/model-page";
import { ViewerFallback } from "@/components/glb-viewer/viewer-fallback";
import { assetNameFromId } from "@/lib/asset-paths";
import { listGlbAssets, MODELS_DIR } from "@/lib/glb-assets";

export async function generateMetadata({ params }: PageProps<"/models/[id]">): Promise<Metadata> {
  const { id } = await params;
  return { title: `${id} · Studio 3DR` };
}

/** `/models/<file name without .glb>` — a library model, addressable and refresh-safe. */
export default function Page({ params }: PageProps<"/models/[id]">) {
  // The id is only known per request: resolve it under Suspense so the shell can prerender.
  return (
    <Suspense fallback={<ViewerFallback />}>
      <Model params={params} />
    </Suspense>
  );
}

async function Model({ params }: { params: PageProps<"/models/[id]">["params"] }) {
  const { id } = await params;
  const name = assetNameFromId(id);
  const { assets } = await listGlbAssets(MODELS_DIR);
  const asset = assets.find((a) => a.name === name);
  if (!asset) notFound();
  return <ModelPage asset={asset} />;
}
