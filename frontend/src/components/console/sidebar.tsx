"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { Logo } from "@/components/shared/logo";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { NAV } from "./nav";

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { can } = useAuth();
  return (
    <div className="flex h-full flex-col">
      <div className="px-5 pt-5 pb-4"><Logo href="/console" /></div>
      <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Console">
        {NAV.map((group) => {
          const items = group.items.filter((i) => can(...i.perms));
          if (!items.length) return null;
          return (
            <div key={group.title} className="mb-4">
              <p className="px-3 pb-1.5 text-[0.65rem] font-semibold tracking-[0.18em] text-muted-foreground/80 uppercase">{group.title}</p>
              <ul className="grid gap-0.5">
                {items.map((item) => {
                  const active = item.href === "/console" ? pathname === "/console" : pathname.startsWith(item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={onNavigate}
                        className={cn(
                          "group flex items-center gap-2.5 rounded-xl px-3 py-2 text-[0.85rem] transition-all",
                          active ? "bg-ink text-white shadow-sm" : "text-foreground/75 hover:bg-foreground/[0.05] hover:text-ink",
                        )}
                      >
                        <item.icon className={cn("size-4", active ? "text-brass" : "text-foreground/50 group-hover:text-brass-deep")} />
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
      <div className="border-t p-3">
        <Link href="/" className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-muted-foreground hover:bg-foreground/5"><ExternalLink className="size-3.5" /> View guest website</Link>
      </div>
    </div>
  );
}
