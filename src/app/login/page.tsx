import type { Metadata } from "next";
import { Box } from "lucide-react";
import { LoginForm } from "@/components/login-form";

export const metadata: Metadata = { title: "Sign in · Studio 3DR" };

/** The only page open to signed-out visitors (see src/proxy.ts). */
export default function LoginPage() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 bg-muted p-6 md:p-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex items-center gap-2 self-center font-medium">
          <div className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Box className="size-4" />
          </div>
          Studio 3DR
        </div>
        <LoginForm />
      </div>
    </div>
  );
}
