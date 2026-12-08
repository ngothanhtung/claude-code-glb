import type { Metadata } from "next";
import { TrashPage } from "@/components/glb-viewer/trash-page";

export const metadata: Metadata = { title: "Trash · Studio 3DR" };

export default function Page() {
  return <TrashPage />;
}
