"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Box, Link2, MoreHorizontal, SquareArrowOutUpRight, X } from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { removeRecentModel, useRecentModels } from "@/components/glb-viewer/recent-models";
import { assetNameFromId, modelHref } from "@/lib/asset-paths";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Library models opened lately in this browser, with open / copy link / forget actions. */
export function NavRecent() {
  const { isMobile } = useSidebar();
  const pathname = usePathname();
  const recent = useRecentModels();
  if (recent.length === 0) return null;

  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      <SidebarGroupLabel>Recent</SidebarGroupLabel>
      <SidebarMenu>
        {recent.map((id) => {
          const href = modelHref(assetNameFromId(id));
          return (
            <SidebarMenuItem key={id}>
              <Tooltip>
                <TooltipTrigger
                  render={<SidebarMenuButton isActive={pathname === href} render={<Link href={href} />} />}
                >
                  <Box />
                  <span className="font-mono text-xs">{id}</span>
                </TooltipTrigger>
                <TooltipContent side="right" className="font-mono">
                  {id}
                </TooltipContent>
              </Tooltip>
              <DropdownMenu>
                <DropdownMenuTrigger render={<SidebarMenuAction showOnHover className="aria-expanded:bg-muted" />}>
                  <MoreHorizontal />
                  <span className="sr-only">More</span>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-fit" side={isMobile ? "bottom" : "right"} align={isMobile ? "end" : "start"}>
                  <DropdownMenuItem render={<Link href={href} />}>
                    <Box />
                    <span>Open model</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => window.open(href, "_blank", "noopener")}>
                    <SquareArrowOutUpRight />
                    <span>Open in new tab</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(new URL(href, location.origin).href)
                        .then(() => toast.success("Link copied", { description: id }))
                    }
                  >
                    <Link2 />
                    <span>Copy link</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => removeRecentModel(id)}>
                    <X />
                    <span>Remove from recent</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}
