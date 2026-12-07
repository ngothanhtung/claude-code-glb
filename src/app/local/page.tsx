import type { Metadata } from "next";
import { LocalModelPage } from "@/components/glb-viewer/local-model-page";

export const metadata: Metadata = { title: "Local file · GLB Viewer" };

export default function Page() {
  return <LocalModelPage />;
}
