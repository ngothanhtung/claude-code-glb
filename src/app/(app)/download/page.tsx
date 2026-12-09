import type { Metadata } from "next";
import { DownloadPage } from "@/components/glb-viewer/download-page";

export const metadata: Metadata = { title: "Download · Studio 3DR" };

/** Batch download of .glb links into the library (editors only; guests are redirected by the proxy). */
export default function Page() {
  return <DownloadPage />;
}
