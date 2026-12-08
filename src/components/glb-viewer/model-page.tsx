"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo } from "react";
import { assetId } from "@/lib/asset-paths";
import type { GlbAsset } from "@/lib/glb-assets";
import { addRecentModel } from "./recent-models";
import { useOpenLocalModel } from "./use-open-local-model";
import { ViewerFallback } from "./viewer-fallback";
import type { ViewerModel } from "./model-viewer";

// WebGL + localStorage-backed settings: client only.
const ModelViewer = dynamic(() => import("./model-viewer"), { ssr: false, loading: ViewerFallback });

/** `/models/[id]` — one library model. */
export function ModelPage({ asset }: { asset: GlbAsset }) {
  const { open } = useOpenLocalModel();
  const model = useMemo<ViewerModel>(
    () => ({ name: asset.name, size: asset.size, url: asset.url, source: "asset", added: asset.added }),
    [asset],
  );
  useEffect(() => addRecentModel(assetId(asset.name)), [asset.name]); // the sidebar's "Recent"
  return (
    <div className="flex h-[calc(100dvh-3.5rem)] flex-col">
      <ModelViewer key={model.url} model={model} onDropModel={open} />
    </div>
  );
}
