"use client";

import type { ComponentProps } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Box, Download, FileBox, Images, LayoutGrid, Trash2, Upload } from "lucide-react";
import { useCanEdit } from "@/components/auth/use-guest";
import { NavMain, type NavItem } from "@/components/nav-main";
import { NavRecent } from "@/components/nav-recent";
import { NavUser } from "@/components/nav-user";
import { useGalleryHref } from "@/components/glb-viewer/gallery-location";
import { BACKGROUNDS_ROUTE } from "@/components/glb-viewer/backgrounds-route";
import { DOWNLOAD_ROUTE } from "@/components/glb-viewer/download-batch";
import { TRASH_ROUTE } from "@/components/glb-viewer/trash-route";
import { LOCAL_ROUTE, useOpenLocalModel } from "@/components/glb-viewer/use-open-local-model";
import { useLocalModel } from "@/components/glb-viewer/viewer-stores";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";

/** The app's navigation: brand, places, recently opened models and the signed-in account. */
export function AppSidebar(props: ComponentProps<typeof Sidebar>) {
  const pathname = usePathname();
  const galleryHref = useGalleryHref();
  const { pick } = useOpenLocalModel();
  const localModel = useLocalModel();
  const canEdit = useCanEdit();

  const items: NavItem[] = [
    { title: "Gallery", url: galleryHref, icon: <LayoutGrid />, isActive: pathname === "/" },
    // Guests only browse the library: no local files, downloads, background library or trash.
    ...(canEdit
      ? [
          ...(localModel
            ? [{ title: localModel.name, url: LOCAL_ROUTE, icon: <FileBox />, isActive: pathname === LOCAL_ROUTE }]
            : []),
          { title: "Open GLB file…", onSelect: pick, icon: <Upload /> },
          { title: "Download", url: DOWNLOAD_ROUTE, icon: <Download />, isActive: pathname === DOWNLOAD_ROUTE },
          {
            title: "Backgrounds",
            url: BACKGROUNDS_ROUTE,
            icon: <Images />,
            isActive: pathname === BACKGROUNDS_ROUTE,
          },
          { title: "Trash", url: TRASH_ROUTE, icon: <Trash2 />, isActive: pathname === TRASH_ROUTE },
        ]
      : []),
  ];

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" tooltip="Studio 3DR" render={<Link href={galleryHref} />}>
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                <Box className="size-4" />
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold">Studio 3DR</span>
                <span className="truncate text-xs text-muted-foreground">GLB viewer</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <NavMain label="Library" items={items} />
        <NavRecent />
      </SidebarContent>
      <SidebarFooter>
        <NavUser />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
