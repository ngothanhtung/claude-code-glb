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
import { modelHref } from "@/lib/asset-paths";
import { downloadOne, urlProblem } from "./download-batch";

/**
 * Top-bar form: download one .glb from a URL into the library. It stays where you are and only
 * reports "Done" (the model isn't opened); the Download page handles batches.
 */
export function QuickDownloadForm({ className }: { className?: string }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [downloading, setDownloading] = useState(false);

  const download = async (e: FormEvent) => {
    e.preventDefault();
    const link = url.trim();
    if (!link || downloading) return;
    const problem = urlProblem(link);
    if (problem) {
      toast.error("Download failed", { description: problem });
      return;
    }

    setDownloading(true);
    const toastId = toast.loading("Downloading…", { description: link });
    try {
      const { status, fileName, detail } = await downloadOne(link);
      const view = { label: "View", onClick: () => router.push(modelHref(fileName)) };
      if (status === "saved") {
        toast.success("Done", { id: toastId, description: [fileName, detail].filter(Boolean).join(" · "), action: view });
      } else {
        toast.info(detail, { id: toastId, description: fileName, action: view });
      }
      setUrl("");
    } catch (error) {
      toast.error("Download failed", { id: toastId, description: (error as Error).message });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <form onSubmit={download} className={cn("flex gap-2", className)}>
      <Label htmlFor="quick-glb-url" className="sr-only">
        Download .glb from URL
      </Label>
      <Input
        id="quick-glb-url"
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
