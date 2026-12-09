import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";

/** Placeholder with the viewer's layout while the page or the 3D bundle loads. */
export function ViewerFallback() {
  return (
    <main className="flex min-h-0 flex-1">
      <section className="flex flex-1 items-center justify-center bg-[radial-gradient(ellipse_at_center,#4a4d53_0%,#2b2d31_55%,#18191b_100%)]">
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" />
          Loading viewer…
        </span>
      </section>
      <aside className="hidden w-80 shrink-0 space-y-4 border-l p-4 md:block">
        {[160, 140, 260].map((h, i) => (
          <Skeleton key={i} className="rounded-xl bg-muted/40" style={{ height: h }} />
        ))}
      </aside>
    </main>
  );
}
