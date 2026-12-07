"use client";

import { useCallback } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { setLocalModel } from "./viewer-stores";

export const LOCAL_ROUTE = "/local";

/**
 * Open a .glb from disk: validate it, keep it in memory (never uploaded) and show it on /local.
 * `pick()` opens the file chooser; `open(file)` handles a dropped / chosen file.
 */
export function useOpenLocalModel() {
  const router = useRouter();
  const pathname = usePathname();

  const open = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      if (!file.name.toLowerCase().endsWith(".glb")) {
        toast.error("Unsupported file", { description: "Please select a .glb file." });
        return;
      }
      const magic = new TextDecoder().decode(await file.slice(0, 4).arrayBuffer());
      if (magic !== "glTF") {
        toast.error("Invalid GLB", { description: "The file header is not a valid binary glTF." });
        return;
      }
      setLocalModel(file);
      if (pathname !== LOCAL_ROUTE) router.push(LOCAL_ROUTE);
    },
    [pathname, router],
  );

  const pick = useCallback(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".glb,model/gltf-binary";
    input.onchange = () => open(input.files?.[0]);
    input.click();
  }, [open]);

  return { open, pick };
}
