import { Link2Off } from "lucide-react";

export default function NotFound() {
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <Link2Off className="size-8 text-muted-foreground" />
      <h1 className="text-lg font-semibold">This model isn&apos;t available</h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        The link may be wrong, or the model was removed from the library.
      </p>
    </div>
  );
}
