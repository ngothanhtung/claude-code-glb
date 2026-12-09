"use client";

import { Download, Lock, Mail } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

/** Who guests can ask for a model (optional; without it the dialog only says to contact the owner). */
const OWNER_CONTACT = process.env.NEXT_PUBLIC_OWNER_CONTACT || null;

/**
 * A guest's Download button: guests can't download, so it explains that and points to the
 * owner. Nothing is fetched — the file stays on the server.
 */
export function GuestDownloadDialog({ name }: { name: string }) {
  const mailto =
    OWNER_CONTACT &&
    `mailto:${OWNER_CONTACT}?${new URLSearchParams({
      subject: `Download request: ${name}`,
      body: `Hi,\n\nI'd like to download the model "${name}" from Studio 3DR.\n\nThanks!`,
    })
      .toString()
      .replace(/\+/g, "%20")}`;

  return (
    <Dialog>
      <DialogTrigger render={<Button size="sm" />}>
        <Download />
        Download
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="mb-2 flex size-10 items-center justify-center rounded-full bg-muted">
            <Lock className="size-5 text-muted-foreground" />
          </div>
          <DialogTitle>Contact the owner to download</DialogTitle>
          <DialogDescription>
            Guests can view models but not download them. To get a copy of{" "}
            <span className="font-mono text-xs break-all text-foreground">{name}</span>, contact the owner
            {OWNER_CONTACT ? (
              <>
                {" "}
                at <span className="text-foreground">{OWNER_CONTACT}</span>.
              </>
            ) : (
              " of this Studio 3DR library."
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
          {mailto && (
            <a href={mailto} className={buttonVariants()}>
              <Mail />
              Contact owner
            </a>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
