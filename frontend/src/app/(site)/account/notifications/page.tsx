"use client";

import useSWR from "swr";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, LoadingBlock } from "@/components/shared/states";
import { api, fetcher } from "@/lib/api";
import { fmtDateTime, label } from "@/lib/format";
import type { Notification } from "@/lib/types";
import { cn } from "@/lib/utils";

export default function NotificationsPage() {
  const { data, mutate } = useSWR<{ items: Notification[]; unread: number }>("/notifications/mine", fetcher);
  return (
    <div>
      <div className="mb-6 flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow mb-2">Notifications</p>
          <h1 className="display text-4xl text-ink">Messages from the hotel</h1>
        </div>
        {!!data?.unread && <Button variant="outline" size="pill" onClick={async () => { await api("/notifications/read", { body: {} }); void mutate(); }}>Mark all read</Button>}
      </div>
      {!data ? <LoadingBlock /> : !data.items.length ? <EmptyState icon={Bell} title="No notifications yet" /> : (
        <ul className="surface divide-y">
          {data.items.map((n) => (
            <li key={n.id} className={cn("flex gap-4 px-5 py-4", !n.readAt && "bg-brass-soft/25")}>
              <span className={cn("mt-2 size-2 shrink-0 rounded-full", n.readAt ? "bg-border" : "bg-brass")} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-medium">{n.title}</p>
                  <p className="text-xs text-muted-foreground">{fmtDateTime(n.createdAt)}</p>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{n.message}</p>
                <p className="mt-1 text-[0.7rem] tracking-wide text-muted-foreground/70 uppercase">{label(n.eventType)}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs text-muted-foreground">Email and SMS copies are recorded as simulated deliveries — no external messaging provider is connected in this deployment.</p>
    </div>
  );
}
