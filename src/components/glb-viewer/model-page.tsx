"use client";

import dynamic from "next/dynamic";
import { useMemo } from "react";
import { assetUrl } from "@/lib/asset-paths";
import type { GlbAsset } from "@/lib/glb-assets";
import { useOpenLocalModel } from "./use-open-local-model";
import { ViewerFallback } from "./viewer-fallback";
import type { ViewerModel } from "./model-viewer";

// WebGL + localStorage-backed settings: client only.
const ModelViewer = dynamic(() => import("./model-viewer"), { ssr: false, loading: ViewerFallback });

/** `/models/[id]` — one library model. */
export function ModelPage({ asset }: { asset: GlbAsset }) {
  const { open } = useOpenLocalModel();
  const model = useMemo<ViewerModel>(
    () => ({ name: asset.name, size: asset.size, url: assetUrl(asset.name), source: "asset", added: asset.added }),
    [asset],
  );
  return (
    <div className="flex h-[calc(100dvh-3.5rem)] flex-col">
      <ModelViewer key={model.url} model={model} onDropModel={open} />
    </div>
  );
}
