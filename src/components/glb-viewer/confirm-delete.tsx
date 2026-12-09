"use client";

import { useState, type ReactElement, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * A delete button that asks first: `render` is the button (its content goes in `children`);
 * clicking it opens an alert dialog, and `onConfirm` runs only after "Delete" is chosen.
 * `tooltip` labels an icon-only button on hover.
 */
export function ConfirmDelete({
  render,
  children,
  title,
  description,
  confirmLabel = "Delete",
  onConfirm,
  tooltip,
}: {
  render: ReactElement;
  children?: ReactNode;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  onConfirm: () => void;
  tooltip?: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = tooltip ? <TooltipTrigger render={render} /> : render;
  const dialog = (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={trigger}>{children}</AlertDialogTrigger>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive">
            <Trash2 />
          </AlertDialogMedia>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              setOpen(false);
              onConfirm();
            }}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  if (!tooltip) return dialog;
  return (
    <Tooltip>
      {dialog}
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}
