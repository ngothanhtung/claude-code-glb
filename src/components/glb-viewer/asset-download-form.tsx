"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { formatBytes } from "@/lib/format";
import type { GlbInfo } from "@/lib/glb-assets";
import { modelHref } from "@/lib/asset-paths";
import { notifyAssetsChanged } from "./viewer-stores";

type DownloadResponse =
  | {
      fileName: string;
      skipped: boolean;
      reason: DuplicateReason | null;
      info: GlbInfo | null;
    }
  | { error: string };

type DownloadFormProps = {
  /** Called with the saved file name (also when it already existed). */
  onDownloaded?: (fileName: string) => void;
  className?: string;
};

/** Top-bar form: download a .glb from a URL into the library (Storage), then tell the gallery to refresh. */
type DuplicateReason = "exists" | "in-progress";

const DUPLICATE_MESSAGES: Record<DuplicateReason, { title: string; detail: string }> = {
  exists: { title: "Already in assets", detail: "A model with this name exists:" },
  "in-progress": { title: "Already downloading", detail: "This model is being downloaded:" },
};

export function AssetDownloadForm({ onDownloaded, className }: DownloadFormProps) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [downloading, setDownloading] = useState(false);

  const download = async (e: FormEvent) => {
    e.preventDefault();
    const link = url.trim();
    if (!link) return;

    setDownloading(true);
    const toastId = toast.loading("Downloading…");
    try {
      const res = await fetch("/api/assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: link }),
      });
      const data: DownloadResponse = await res.json();
      if ("error" in data) {
        toast.error("Download failed", { id: toastId, description: data.error });
        return;
      }

      notifyAssetsChanged(); // the gallery (if mounted) reloads its list
      if (data.skipped) {
        const { title, detail } = DUPLICATE_MESSAGES[data.reason ?? "exists"];
        toast.info(title, {
          id: toastId,
          description: `${detail} ${data.fileName}`,
          action: { label: "View", onClick: () => router.push(modelHref(data.fileName)) },
        });
      } else {
        const info = data.info!;
        toast.success(`Saved ${data.fileName}`, {
          id: toastId,
          description: `${formatBytes(info.size)} · ${info.generator}`,
        });
      }
      setUrl("");
      onDownloaded?.(data.fileName);
    } catch (error) {
      toast.error("Download failed", { id: toastId, description: (error as Error).message });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <form onSubmit={download} className={cn("flex gap-2", className)}>
      <Label htmlFor="glb-url" className="sr-only">
        Download .glb from URL
      </Label>
      <Input
        id="glb-url"
        type="url"
        placeholder="Paste a .glb URL to download into the library"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        disabled={downloading}
        className="font-mono text-xs"
      />
      <Button type="submit" size="icon" variant="outline" disabled={downloading || !url.trim()} aria-label="Download">
        {downloading ? <Spinner /> : <Download />}
      </Button>
    </form>
  );
}
