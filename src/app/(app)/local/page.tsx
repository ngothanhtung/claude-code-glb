import type { Metadata } from "next";
import { LocalModelPage } from "@/components/glb-viewer/local-model-page";

export const metadata: Metadata = { title: "Local file · Studio 3DR" };

export default function Page() {
  return <LocalModelPage />;
}
