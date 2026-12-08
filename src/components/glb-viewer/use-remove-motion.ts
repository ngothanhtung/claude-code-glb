"use client";

import { useCallback } from "react";
import { toast } from "sonner";
import type { LibraryMotion } from "./motion-library";

/**
 * Remove an animation from a character (dev server only). The server moves its file to
 * .trash/, so the toast offers Undo for a while. `onChanged` runs after a removal or a restore
 * (reload the library).
 */
export function useRemoveMotion(modelId: string | null, onChanged: () => void) {
  const restore = useCallback(
    async (trashId: string, label: string) => {
      const toastId = toast.loading(`Restoring ${label}…`);
      try {
        const res = await fetch("/api/animations/restore", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ trashId }),
        });
        const data = (await res.json()) as { name: string } | { error: string };
        if ("error" in data) throw new Error(data.error);
        onChanged();
        toast.success(`Restored ${label}`, { id: toastId });
      } catch (error) {
        toast.error("Could not restore", { id: toastId, description: (error as Error).message });
      }
    },
    [onChanged],
  );

  return useCallback(
    async (motion: LibraryMotion): Promise<boolean> => {
      if (!modelId) return false;
      const toastId = toast.loading(`Removing ${motion.label}…`);
      try {
        const params = new URLSearchParams({ model: modelId, name: motion.file });
        const res = await fetch(`/api/animations?${params}`, { method: "DELETE" });
        const data = (await res.json()) as { trashId: string } | { error: string };
        if ("error" in data) throw new Error(data.error);
        onChanged();
        toast.success(`Removed ${motion.label}`, {
          id: toastId,
          description: "Moved to .trash/",
          duration: 10_000,
          action: { label: "Undo", onClick: () => void restore(data.trashId, motion.label) },
        });
        return true;
      } catch (error) {
        toast.error("Could not remove", { id: toastId, description: (error as Error).message });
        return false;
      }
    },
    [modelId, onChanged, restore],
  );
}
