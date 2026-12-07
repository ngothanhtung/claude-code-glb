import type { ReactNode } from "react";
import { Upload } from "lucide-react";

export function EmptyState({ title, hint, onBrowse }: { title: ReactNode; hint: ReactNode; onBrowse: () => void }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <button
        onClick={onBrowse}
        className="group flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border-2 border-dashed border-border px-8 py-14 text-center transition-colors hover:border-primary/50 hover:bg-muted/30"
      >
        <div className="flex size-14 items-center justify-center rounded-2xl bg-muted transition-transform group-hover:scale-105">
          <Upload className="size-6 text-muted-foreground" />
        </div>
        <div className="space-y-1">
          <p className="font-medium">{title}</p>
          <p className="text-sm text-muted-foreground">{hint}</p>
        </div>
      </button>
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
