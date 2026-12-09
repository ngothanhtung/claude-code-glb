"use client";

import { useEffect, useState } from "react";
import { onAuthStateChanged, sendPasswordResetEmail, signOut, type User } from "firebase/auth";
import { ChevronsUpDown, KeyRound, LogOut } from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { firebaseAuth } from "@/lib/firebase-client";
import { guestAccount } from "@/lib/firebase-config";

/** The shared view-only guest account (or an anonymous user). */
const isGuest = (user: User) => user.isAnonymous || user.uid === guestAccount?.uid;

/** "admin@studio3dr.ai" → "AD"; a display name → its initials; a guest → "G". */
function initials(user: User): string {
  if (isGuest(user)) return "G";
  const source = user.displayName?.trim() || user.email?.split("@")[0] || "?";
  const words = source.split(/[\s._-]+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : source.slice(0, 2)).toUpperCase();
}

function UserIdentity({ user }: { user: User }) {
  return (
    <>
      <Avatar>
        {user.photoURL && <AvatarImage src={user.photoURL} alt="" />}
        <AvatarFallback>{initials(user)}</AvatarFallback>
      </Avatar>
      <div className="grid flex-1 text-left text-sm leading-tight">
        <span className="truncate font-medium">
          {isGuest(user) ? "Guest" : user.displayName || user.email?.split("@")[0]}
        </span>
        <span className="truncate text-xs text-muted-foreground">{isGuest(user) ? "View only" : user.email}</span>
      </div>
    </>
  );
}

/** The signed-in Firebase account; signing out lets <AuthSync /> take over (→ /login). */
export function NavUser() {
  const { isMobile } = useSidebar();
  const [user, setUser] = useState<User | null>(null);
  useEffect(() => onAuthStateChanged(firebaseAuth(), setUser), []);

  if (!user) {
    return (
      <div className="flex items-center gap-2 p-2">
        <Skeleton className="size-8 rounded-full" />
        <Skeleton className="h-4 flex-1 group-data-[collapsible=icon]:hidden" />
      </div>
    );
  }

  const resetPassword = async () => {
    if (!user.email) return;
    try {
      await sendPasswordResetEmail(firebaseAuth(), user.email);
      toast.success("Password reset email sent", { description: user.email });
    } catch (error) {
      toast.error("Could not send the email", { description: (error as Error).message });
    }
  };

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" className="aria-expanded:bg-muted" />}>
            <UserIdentity user={user} />
            <ChevronsUpDown className="ml-auto size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-56" side={isMobile ? "bottom" : "right"} align="end" sideOffset={4}>
            <DropdownMenuGroup>
              <DropdownMenuLabel className="p-0 font-normal">
                <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
                  <UserIdentity user={user} />
                </div>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            {!isGuest(user) && (
              <>
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={() => void resetPassword()} disabled={!user.email}>
                    <KeyRound />
                    Change password
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onClick={() => void signOut(firebaseAuth())}>
              <LogOut />
              {isGuest(user) ? "Leave guest mode" : "Log out"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
