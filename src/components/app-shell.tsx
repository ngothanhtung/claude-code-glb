"use client";

import { Suspense, useCallback, useSyncExternalStore, type ReactNode } from "react";
import { AppSidebar } from "@/components/app-sidebar";
import { Sidebar, SidebarInset, SidebarProvider } from "@/components/ui/sidebar";

/* The sidebar's expanded / collapsed state survives reloads in the `sidebar_state` cookie
   (written by SidebarProvider); read on the client so the layout can stay static. */
const COOKIE = "sidebar_state";
const listeners = new Set<() => void>();

const readOpen = () => !document.cookie.split("; ").includes(`${COOKIE}=false`);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Sidebar + the page area (header and content) for every signed-in page. */
export function AppShell({ header, children }: { header: ReactNode; children: ReactNode }) {
  const open = useSyncExternalStore(subscribe, readOpen, () => true);
  const setOpen = useCallback((value: boolean) => {
    document.cookie = `${COOKIE}=${value}; path=/; max-age=${60 * 60 * 24 * 365}; SameSite=Lax`;
    listeners.forEach((listener) => listener());
  }, []);

  return (
    <SidebarProvider open={open} onOpenChange={setOpen}>
      {/* It highlights the current route (request-time on /models/[id]): an empty rail until then. */}
      <Suspense fallback={<Sidebar collapsible="icon" />}>
        <AppSidebar />
      </Suspense>
      <SidebarInset className="min-w-0">
        {header}
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}
