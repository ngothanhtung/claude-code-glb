import { Suspense } from "react";
import { GalleryFallback, GalleryPage } from "@/components/glb-viewer/gallery-page";

export default function Home() {
  return (
    // The gallery reads ?page= — keep the rest of the route in the static shell.
    <Suspense fallback={<GalleryFallback />}>
      <GalleryPage />
    </Suspense>
  );
}
