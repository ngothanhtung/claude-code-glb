"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Classes of the floating bars over the stage (toolbar, animation timeline): one height, one look. */
export const STAGE_BAR = "flex h-9 items-center gap-1 rounded-xl border bg-background/80 p-1 shadow-lg backdrop-blur";

/** aria-keyshortcuts wants key names, not the symbols shown. */
const KEY_NAMES: Record<string, string> = { "←": "ArrowLeft", "→": "ArrowRight", "↑": "ArrowUp", "↓": "ArrowDown" };

/** An icon button of the bars over the stage, with its label (and keyboard shortcut) as tooltip. */
export function StageButton({
  label,
  shortcut,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  /** Key shown in the tooltip, e.g. "Space" or "←". */
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={active ? "secondary" : "ghost"}
            size="icon-sm"
            onClick={onClick}
            disabled={disabled}
            aria-label={label}
            aria-keyshortcuts={shortcut && (KEY_NAMES[shortcut] ?? shortcut)}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>
        {label}
        {shortcut && <Kbd>{shortcut}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}
