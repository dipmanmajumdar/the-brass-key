"use client";

import useSWR from "swr";
import { Bell, CheckCheck } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { api, fetcher } from "@/lib/api";
import { ago } from "@/lib/format";
import type { Notification } from "@/lib/types";
import { cn } from "@/lib/utils";

export function NotificationBell({ className }: { className?: string }) {
  const { data, mutate } = useSWR<{ items: Notification[]; unread: number }>("/notifications/mine", fetcher, { refreshInterval: 30_000 });
  const markAll = async () => {
    await api("/notifications/read", { body: {} });
    void mutate();
  };
  const unread = data?.unread ?? 0;
  return (
    <Popover onOpenChange={(open) => open && mutate()}>
      <PopoverTrigger asChild>
        <button aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`} className={cn("relative flex size-9 items-center justify-center rounded-full transition-colors hover:bg-foreground/5", className)}>
          <Bell className="size-[1.1rem]" />
          {unread > 0 && (
            <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-brass px-1 text-[0.6rem] leading-4 font-semibold text-white">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,22rem)] p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <p className="text-sm font-semibold">Notifications</p>
          {unread > 0 && (
            <button onClick={markAll} className="flex items-center gap-1 text-xs text-brass-deep hover:underline">
              <CheckCheck className="size-3.5" /> Mark all read
            </button>
          )}
        </div>
        <ScrollArea className="max-h-96">
          {!data?.items.length ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">You’re all caught up.</p>
          ) : (
            <ul className="divide-y">
              {data.items.map((n) => (
                <li key={n.id} className={cn("px-4 py-3", !n.readAt && "bg-brass-soft/30")}>
                  <div className="flex items-start gap-2">
                    {!n.readAt && <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-brass" />}
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{n.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{n.message}</p>
                      <p className="mt-1 text-[0.7rem] text-muted-foreground/70">{ago(n.createdAt)}</p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
