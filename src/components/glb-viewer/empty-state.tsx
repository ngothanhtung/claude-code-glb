import type { ReactNode } from "react";
import { Boxes, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

/** Nothing to show yet; with `onBrowse`, a button to choose a .glb (omit it for guests). */
export function EmptyState({ title, hint, onBrowse }: { title: ReactNode; hint: ReactNode; onBrowse?: () => void }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <Empty className="max-w-md flex-none border py-14">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            {onBrowse ? <Upload /> : <Boxes />}
          </EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{hint}</EmptyDescription>
        </EmptyHeader>
        {onBrowse && (
          <EmptyContent>
            <Button onClick={onBrowse}>
              <Upload />
              Choose a .glb file
            </Button>
          </EmptyContent>
        )}
      </Empty>
    </div>
  );
}

/** Dashed overlay shown while a file is dragged over a drop target. */
export function DropOverlay({ children, fixed }: { children: ReactNode; fixed?: boolean }) {
  return (
    <div
      className={`pointer-events-none ${fixed ? "fixed top-17" : "absolute top-3"} inset-x-3 bottom-3 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-primary/60 bg-primary/5 backdrop-blur-[1px]`}
    >
      <div className="flex flex-col items-center gap-2 text-sm font-medium">
        <Upload className="size-6" />
        {children}
      </div>
    </div>
  );
}
