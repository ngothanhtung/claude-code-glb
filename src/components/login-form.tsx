"use client";

import { useEffect, useState, type ComponentProps, type FormEvent } from "react";
import { cn } from "cn";
import { FirebaseError } from "firebase/app";
import { onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword } from "firebase/auth";
import { Eye } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { firebaseAuth, writeSessionCookie } from "@/lib/firebase-client";
import { guestAccount } from "@/lib/firebase-config";

/** Where to go after signing in: the ?next= path, if it's one of ours. */
function nextPath(): string {
  const next = new URLSearchParams(location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") ? next : "/";
}

/** Full navigation, so the server sees the new cookie on every request from here on. */
function enter(token: string) {
  writeSessionCookie(token);
  location.replace(nextPath());
}

const MESSAGES: Record<string, string> = {
  "auth/invalid-credential": "Wrong email or password.",
  "auth/invalid-email": "That email address doesn't look right.",
  "auth/missing-email": "Enter your email address first.",
  "auth/user-disabled": "This account has been disabled.",
  "auth/too-many-requests": "Too many attempts. Wait a moment and try again.",
  "auth/network-request-failed": "Can't reach Firebase. Check your connection.",
};

const messageFor = (error: unknown) =>
  MESSAGES[error instanceof FirebaseError ? error.code : ""] ?? (error as Error).message;

/**
 * Email + password sign-in with Firebase Auth (accounts are created in the Firebase console),
 * or "Continue as guest" (the shared guest account, when set up): look at the gallery and
 * models, change nothing.
 */
export function LoginForm({ className, ...props }: ComponentProps<"div">) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"login" | "guest" | null>(null);
  const [checking, setChecking] = useState(true);
  /** The message, and the field it belongs to (wrong credentials show under the password). */
  const [error, setError] = useState<{ field: "email" | "password"; message: string } | null>(null);

  // Already signed in (only the cookie expired): go straight back.
  useEffect(
    () =>
      onAuthStateChanged(firebaseAuth(), async (user) => {
        if (user) enter(await user.getIdToken());
        else setChecking(false);
      }),
    [],
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy("login");
    setError(null);
    try {
      const { user } = await signInWithEmailAndPassword(firebaseAuth(), email.trim(), password);
      enter(await user.getIdToken());
    } catch (err) {
      setError({ field: "password", message: messageFor(err) });
      setBusy(null);
    }
  };

  const continueAsGuest = async () => {
    if (!guestAccount) return;
    setBusy("guest");
    setError(null);
    try {
      const { user } = await signInWithEmailAndPassword(firebaseAuth(), guestAccount.email, guestAccount.password);
      enter(await user.getIdToken());
    } catch (err) {
      toast.error("Could not continue as guest", { description: messageFor(err) });
      setBusy(null);
    }
  };

  const resetPassword = async () => {
    setError(null);
    if (!email.trim()) {
      setError({ field: "email", message: MESSAGES["auth/missing-email"] });
      return;
    }
    try {
      await sendPasswordResetEmail(firebaseAuth(), email.trim());
      toast.success("Check your inbox", {
        description: `If ${email.trim()} has an account, a password reset link is on its way.`,
      });
    } catch (err) {
      setError({ field: "email", message: messageFor(err) });
    }
  };

  const emailError = error?.field === "email" ? error.message : null;
  const passwordError = error?.field === "password" ? error.message : null;

  const disabled = busy !== null || checking;

  return (
    <div className={cn("flex flex-col gap-6", className)} {...props}>
      <Card>
        <CardHeader className="text-center">
          <CardTitle className="text-xl">Welcome back</CardTitle>
          <CardDescription>Sign in with your Studio 3DR account</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} aria-busy={disabled}>
            <FieldGroup>
              <Field data-invalid={emailError ? true : undefined}>
                <FieldLabel htmlFor="email">Email</FieldLabel>
                <Input
                  id="email"
                  type="email"
                  placeholder="you@studio3dr.ai"
                  autoComplete="username"
                  autoFocus
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={disabled}
                  aria-invalid={emailError ? true : undefined}
                />
                {emailError && <FieldError>{emailError}</FieldError>}
              </Field>
              <Field data-invalid={passwordError ? true : undefined}>
                <div className="flex items-center">
                  <FieldLabel htmlFor="password">Password</FieldLabel>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    onClick={() => void resetPassword()}
                    disabled={disabled}
                    className="ml-auto h-auto p-0 text-sm text-foreground"
                  >
                    Forgot your password?
                  </Button>
                </div>
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={disabled}
                  aria-invalid={passwordError ? true : undefined}
                />
                {passwordError && <FieldError>{passwordError}</FieldError>}
              </Field>
              <Field>
                <Button type="submit" disabled={disabled}>
                  {(checking || busy === "login") && <Spinner />}
                  {checking ? "Checking session…" : "Login"}
                </Button>
              </Field>
              {guestAccount ? (
                <>
                  <FieldSeparator className="*:data-[slot=field-separator-content]:bg-card">Or</FieldSeparator>
                  <Field>
                    <Button type="button" variant="outline" disabled={disabled} onClick={() => void continueAsGuest()}>
                      {busy === "guest" ? <Spinner /> : <Eye />}
                      Continue as guest
                    </Button>
                    <FieldDescription className="text-center">
                      Guests can browse and view models only. For an account, ask your Studio 3DR admin.
                    </FieldDescription>
                  </Field>
                </>
              ) : (
                <FieldDescription className="text-center">No account? Ask your Studio 3DR admin to add you.</FieldDescription>
              )}
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
