"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { BedDouble, LayoutDashboard, LifeBuoy, LogOut, UserRound } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/lib/auth";
import { initials, label } from "@/lib/format";

export function UserMenu() {
  const { user, isStaff, logout } = useAuth();
  const router = useRouter();
  if (!user) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex size-9 items-center justify-center rounded-full bg-ink text-xs font-semibold text-white ring-2 ring-white/60 transition-transform hover:scale-105" aria-label="Account menu">
          {initials(user.fullName)}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <p className="text-sm font-medium">{user.fullName}</p>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
          <p className="mt-1 text-[0.7rem] text-brass-deep">{label(user.role)}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {isStaff && (
          <DropdownMenuItem asChild>
            <Link href="/console"><LayoutDashboard /> Staff console</Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <Link href="/account"><BedDouble /> My stays</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/account/profile"><UserRound /> Profile & preferences</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/account/support"><LifeBuoy /> Help & complaints</Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => { logout(); router.push("/"); }}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
