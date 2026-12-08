import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { AppHeader, AppHeaderFallback } from "@/components/glb-viewer/app-header";

/** Every signed-in page: sidebar on the left, header + page on the right. (/login has neither.) */
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <AppShell
      header={
        // The header reads the URL, which is request-time data on /models/[id].
        <Suspense fallback={<AppHeaderFallback />}>
          <AppHeader />
        </Suspense>
      }
    >
      {children}
    </AppShell>
  );
}
