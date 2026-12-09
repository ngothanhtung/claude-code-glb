"use client";

import dynamic from "next/dynamic";
import type { SharedModel } from "@/lib/shared-model";
import { Spinner } from "@/components/ui/spinner";

/** Placeholder while the share page or the 3D bundle loads. */
export function SharedFallback() {
  return (
    <div className="flex h-dvh items-center justify-center bg-[radial-gradient(ellipse_at_center,#4a4d53_0%,#2b2d31_55%,#18191b_100%)]">
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner className="size-4" />
        Loading viewer…
      </span>
    </div>
  );
}

// WebGL: client only.
const SharedViewer = dynamic(() => import("./shared-viewer"), { ssr: false, loading: SharedFallback });

/** `/view/[id]` — a view-only share link. */
export function SharedPage({ model, view }: { model: SharedModel; view: string | null }) {
  return <SharedViewer model={model} view={view} />;
}
