"use client";

import { useState } from "react";
import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { NotificationBell } from "@/components/shared/notification-bell";
import { RequireAuth } from "@/components/shared/require-auth";
import { Logo } from "@/components/shared/logo";
import { SidebarNav } from "@/components/console/sidebar";
import { UserMenu } from "@/components/site/user-menu";
import { useAuth } from "@/lib/auth";
import { label } from "@/lib/format";

function Shell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  return (
    <div className="min-h-dvh bg-[radial-gradient(ellipse_at_top_right,var(--brass-soft),transparent_45%)]">
      <aside className="glass fixed inset-y-3 left-3 z-40 hidden w-64 overflow-hidden rounded-3xl shadow-[0_20px_50px_-30px_oklch(0.2_0.01_70/0.45)] lg:block">
        <SidebarNav />
      </aside>
      <div className="min-w-0 lg:pl-[17.5rem]">
        <header className="glass sticky top-3 z-30 mx-3 mt-3 flex h-14 items-center justify-between gap-3 rounded-2xl px-3 shadow-sm lg:mx-0 lg:mr-3">
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="icon-lg" className="rounded-full lg:hidden" onClick={() => setOpen(true)} aria-label="Open navigation"><Menu /></Button>
            <span className="lg:hidden"><Logo href="/console" /></span>
            <p className="hidden text-sm text-muted-foreground lg:block">
              Staff console · <span className="text-ink">{user?.fullName}</span> <span className="text-brass-deep">({label(user?.role)})</span>
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <NotificationBell />
            <UserMenu />
          </div>
        </header>
        <main className="min-w-0 px-4 py-6 sm:px-6 lg:pr-6 lg:pl-3">{children}</main>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-72 p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SidebarNav onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    </div>
  );
}

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth staff>
      <Shell>{children}</Shell>
    </RequireAuth>
  );
}
