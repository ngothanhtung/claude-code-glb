import type { Metadata } from "next";
import { BackgroundsPage } from "@/components/glb-viewer/backgrounds-page";

export const metadata: Metadata = { title: "Backgrounds · Studio 3DR" };

/** Shared backgrounds and models' own (editors only; guests are redirected by the proxy). */
export default function Page() {
  return <BackgroundsPage />;
}
