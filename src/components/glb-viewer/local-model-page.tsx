"use client";

import dynamic from "next/dynamic";
import { useMemo } from "react";
import { EmptyState } from "./empty-state";
import { useOpenLocalModel } from "./use-open-local-model";
import { ViewerFallback } from "./viewer-fallback";
import { useLocalModel } from "./viewer-stores";
import type { ViewerModel } from "./model-viewer";

const ModelViewer = dynamic(() => import("./model-viewer"), { ssr: false, loading: ViewerFallback });

/**
 * `/local` — a .glb opened from disk. The file only lives in memory, so after a refresh
 * there's nothing to show and the user is asked to pick it again.
 */
export function LocalModelPage() {
  const local = useLocalModel();
  const { open, pick } = useOpenLocalModel();
  const model = useMemo<ViewerModel | null>(() => (local ? { ...local, source: "local" } : null), [local]);

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] flex-col">
      {model ? (
        <ModelViewer key={model.url} model={model} onDropModel={open} />
      ) : (
        <EmptyState
          title="Choose the .glb file again"
          hint="Local files stay in your browser's memory only, so they aren't kept after a refresh."
          onBrowse={pick}
        />
      )}
    </div>
  );
}
