"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Menu } from "lucide-react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Logo } from "@/components/shared/logo";
import { NotificationBell } from "@/components/shared/notification-bell";
import { UserMenu } from "./user-menu";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/rooms", label: "Rooms & Suites" },
  { href: "/offers", label: "Offers" },
  { href: "/dining", label: "Dining" },
  { href: "/reviews", label: "Guest stories" },
];

export function Navbar() {
  const pathname = usePathname();
  const { user, isStaff, loading } = useAuth();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className="no-print fixed inset-x-0 top-3 z-50 px-3 sm:top-4">
      <motion.nav
        initial={{ y: -24, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        className={cn(
          "glass mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 rounded-full pr-2 pl-3 transition-shadow duration-500 sm:pl-4",
          scrolled ? "shadow-[0_10px_40px_-12px_oklch(0.2_0.01_70/0.28)]" : "shadow-[0_4px_20px_-12px_oklch(0.2_0.01_70/0.2)]",
        )}
        aria-label="Main"
      >
        <Logo />
        <ul className="hidden items-center gap-1 lg:flex">
          {LINKS.map((l) => (
            <li key={l.href}>
              <Link
                href={l.href}
                className={cn(
                  "rounded-full px-3.5 py-2 text-sm transition-colors",
                  pathname.startsWith(l.href) ? "bg-foreground/[0.06] text-ink" : "text-foreground/70 hover:text-ink",
                )}
              >
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-1.5">
          {!loading && user ? (
            <>
              {isStaff && (
                <Button asChild variant="ghost" size="pill" className="hidden md:inline-flex">
                  <Link href="/console">Console</Link>
                </Button>
              )}
              <NotificationBell />
              <UserMenu />
            </>
          ) : (
            !loading && (
              <Button asChild variant="ghost" size="pill" className="hidden sm:inline-flex">
                <Link href="/login">Sign in</Link>
              </Button>
            )
          )}
          <Button asChild variant="default" size="pill" className="hidden sm:inline-flex">
            <Link href="/rooms">Book a stay</Link>
          </Button>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon-lg" className="rounded-full lg:hidden" aria-label="Open menu">
                <Menu />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-[85vw] max-w-sm">
              <SheetHeader>
                <SheetTitle className="sr-only">Menu</SheetTitle>
                <Logo />
              </SheetHeader>
              <nav className="mt-2 flex flex-col gap-1 px-4">
                {[...LINKS, ...(user ? [{ href: "/account", label: "My stays" }] : []), ...(isStaff ? [{ href: "/console", label: "Staff console" }] : [])].map((l) => (
                  <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="rounded-xl px-3 py-3 font-display text-2xl text-ink hover:bg-muted">
                    {l.label}
                  </Link>
                ))}
              </nav>
              <div className="mt-auto grid gap-2 p-4">
                {!user && (
                  <Button asChild variant="outline" size="xl"><Link href="/login" onClick={() => setOpen(false)}>Sign in</Link></Button>
                )}
                <Button asChild size="xl"><Link href="/rooms" onClick={() => setOpen(false)}>Book a stay</Link></Button>
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </motion.nav>
    </header>
  );
}
