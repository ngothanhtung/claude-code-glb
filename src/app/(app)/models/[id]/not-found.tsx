import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

export default function ModelNotFound() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        <FileQuestion className="size-8 text-muted-foreground" />
        <h1 className="font-medium">Model not found</h1>
        <p className="text-sm text-muted-foreground">
          There&apos;s no such model in public/assets/models — it may have been renamed or deleted.
        </p>
        <Link href="/" className={buttonVariants({ variant: "outline", size: "sm" })}>
          Back to models
        </Link>
      </div>
    </main>
  );
}
