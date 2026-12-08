"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { modelHref } from "@/lib/asset-paths";
import { notifyAssetsChanged } from "./viewer-stores";

/**
 * Delete a library model (dev server only). The server moves it — with its thumbnail and own
 * animations — to .trash/, so the toast offers Undo for a while.
 * Resolves true once the model is gone.
 */
export function useDeleteAsset() {
  const router = useRouter();

  const restore = useCallback(
    async (trashId: string, name: string) => {
      const toastId = toast.loading(`Restoring ${name}…`);
      try {
        const res = await fetch("/api/assets/restore", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ trashId }),
        });
        const data = (await res.json()) as { name: string } | { error: string };
        if ("error" in data) throw new Error(data.error);
        notifyAssetsChanged();
        toast.success(`Restored ${data.name}`, {
          id: toastId,
          action: { label: "View", onClick: () => router.push(modelHref(data.name)) },
        });
      } catch (error) {
        toast.error("Could not restore", { id: toastId, description: (error as Error).message });
      }
    },
    [router],
  );

  return useCallback(
    async (name: string): Promise<boolean> => {
      const toastId = toast.loading(`Deleting ${name}…`);
      try {
        const res = await fetch(`/api/assets?name=${encodeURIComponent(name)}`, { method: "DELETE" });
        const data = (await res.json()) as { trashId: string } | { error: string };
        if ("error" in data) throw new Error(data.error);
        notifyAssetsChanged();
        toast.success(`Deleted ${name}`, {
          id: toastId,
          description: "Moved to .trash/ with its thumbnail and animations",
          duration: 10_000,
          action: { label: "Undo", onClick: () => void restore(data.trashId, name) },
        });
        return true;
      } catch (error) {
        toast.error("Could not delete", { id: toastId, description: (error as Error).message });
        return false;
      }
    },
    [restore],
  );
}
