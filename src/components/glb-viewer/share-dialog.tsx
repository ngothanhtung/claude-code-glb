"use client";

import { useEffect, useState, type RefObject } from "react";
import { Check, CloudAlert, CloudCheck, Copy, ExternalLink, Eye, ImageOff, Video } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { sharePath } from "@/lib/share-link";
import { cn } from "@/lib/utils";
import type { CameraControls, CameraView } from "./free-orbit-controls";

/**
 * Share a library model as a view-only link: anyone with it sees the model with its saved look
 * — every right-panel setting (lighting, exposure, lens, aperture, frame, shadows…) and the
 * background — no sign-in, no download, no editing. Optionally the link opens at the camera
 * angle on screen now.
 *
 * For editors (`prepare`), opening the dialog first saves the look on screen to the model, so
 * the link shows exactly that; others share the look last saved.
 */
export function ShareDialog({
  open,
  onOpenChange,
  modelId,
  camera,
  prepare,
  localBackground,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  modelId: string;
  camera: RefObject<CameraControls | null>;
  /** Save the look on screen to the model (editors). */
  prepare?: () => Promise<void>;
  /** The background is a local image: it can't be part of the link. */
  localBackground: boolean;
}) {
  const [saving, setSaving] = useState<"saving" | "saved" | "error" | null>(null);
  const [opened, setOpened] = useState(false);
  if (open !== opened) {
    setOpened(open);
    if (open && prepare) setSaving("saving");
  }
  useEffect(() => {
    if (!open || !prepare) return;
    let cancelled = false;
    prepare()
      .then(() => !cancelled && setSaving("saved"))
      .catch(() => !cancelled && setSaving("error"));
    return () => {
      cancelled = true;
    };
    // Once per opening: the dialog covers the panel, so the look can't change meanwhile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const busy = saving === "saving";

  const [withView, setWithView] = useState(false);
  /** The camera when the option was turned on (the dialog covers the stage, so it can't move meanwhile). */
  const [view, setView] = useState<CameraView | null>(null);
  const [copied, setCopied] = useState(false);

  const url =
    typeof window === "undefined" ? "" : `${window.location.origin}${sharePath(modelId, withView ? view : undefined)}`;

  const toggleView = (on: boolean) => {
    setWithView(on);
    setView(on ? (camera.current?.getView() ?? null) : null);
    setCopied(false);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Link copied", { description: "Anyone with the link can view this model." });
    } catch {
      toast.error("Could not copy the link — select it and copy it by hand");
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setCopied(false);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Share</DialogTitle>
          <DialogDescription>
            A view-only link: anyone who has it can look at this model — no sign-in, no download, no editing.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex gap-2">
            <Input
              readOnly
              value={url}
              aria-label="Share link"
              className="font-mono text-xs"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button onClick={copy} disabled={busy} className="shrink-0">
              {copied ? <Check /> : <Copy />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>

          <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
            <div className="space-y-0.5">
              <Label htmlFor="share-view" className="flex items-center gap-1.5">
                <Video className="size-3.5" />
                Open at this camera angle
              </Label>
              <p className="text-xs text-muted-foreground">
                The angle, zoom and framing on screen now. Off: the model opens fitted to the view.
              </p>
            </div>
            <Switch id="share-view" checked={withView} onCheckedChange={toggleView} />
          </div>

          <div className="space-y-1.5 rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
            {saving === "saving" && (
              <p className="flex items-center gap-1.5">
                <Spinner className="size-3.5" />
                Saving the look on screen to this model…
              </p>
            )}
            {saving === "saved" && (
              <p className="flex items-start gap-1.5 text-foreground">
                <CloudCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
                Saved — the link shows this model exactly as set up now.
              </p>
            )}
            {saving === "error" && (
              <p className="flex items-start gap-1.5 text-destructive">
                <CloudAlert className="mt-0.5 size-3.5 shrink-0" />
                Couldn&apos;t save the look — the link shows the one saved before.
              </p>
            )}
            <p className="flex items-start gap-1.5">
              <Eye className="mt-0.5 size-3.5 shrink-0" />
              <span>
                Includes everything in the right panel — lighting, exposure, temperature, focus, blur, frame,
                shadows, white model, auto rotate — and the background.
                {prepare ? " Later changes are saved too, and show up on the same link." : " Viewers see the look last saved by an editor."}
              </span>
            </p>
            {localBackground && (
              <p className="flex items-start gap-1.5 text-amber-500">
                <ImageOff className="mt-0.5 size-3.5 shrink-0" />
                The background is an image from this computer — it isn&apos;t shared. Upload it to the model to include it.
              </p>
            )}
          </div>
        </div>

        <div className="flex justify-end">
          <a
            href={url}
            target="_blank"
            rel="noopener"
            aria-disabled={busy}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), busy && "pointer-events-none opacity-50")}
          >
            <ExternalLink />
            Open link
          </a>
        </div>
      </DialogContent>
    </Dialog>
  );
}
