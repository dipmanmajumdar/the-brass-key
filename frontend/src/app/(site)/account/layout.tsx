"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { RequireAuth } from "@/components/shared/require-auth";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/account", label: "My stays" },
  { href: "/account/profile", label: "Profile" },
  { href: "/account/notifications", label: "Notifications" },
  { href: "/account/support", label: "Help & complaints" },
];

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <RequireAuth>
      <div className="mx-auto max-w-6xl px-5 pt-24 sm:pt-28">
        <nav className="-mx-5 mb-8 flex gap-1 overflow-x-auto px-5 [scrollbar-width:none]" aria-label="Account">
          {TABS.map((t) => {
            const active = t.href === "/account" ? pathname === "/account" || pathname.startsWith("/account/reservations") : pathname.startsWith(t.href);
            return (
              <Link key={t.href} href={t.href} className={cn("rounded-full px-4 py-2 text-sm whitespace-nowrap transition-colors", active ? "bg-ink text-white" : "text-foreground/70 hover:bg-foreground/5")}>
                {t.label}
              </Link>
            );
          })}
        </nav>
        {children}
      </div>
    </RequireAuth>
  );
}
