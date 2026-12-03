"use client";

import { useState } from "react";
import useSWR from "swr";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { TicketThread } from "@/components/shared/ticket-thread";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { FilterChips } from "@/components/console/toolbar";
import { fetcher } from "@/lib/api";
import { ago, label } from "@/lib/format";

type Ticket = { id: number; code: string; subject: string; category: string; priority: string; status: string; escalationLevel: number; requesterName: string; assigneeName: string | null; reservationCode: string | null; updatedAt: string };

export default function ComplaintsPage() {
  const [status, setStatus] = useState("OPEN,IN_PROGRESS,ESCALATED");
  const { data, mutate } = useSWR<{ items: Ticket[]; handlers: { id: string; fullName: string }[] }>(`/tickets${status ? `?status=${status}` : ""}`, fetcher, { refreshInterval: 30_000 });
  const [open, setOpen] = useState<number | null>(null);
  return (
    <Gate perms={["tickets.manage"]}>
      <PageHeader eyebrow="Guest relations" title="Complaints & support" description="Track every complaint from report to resolution, with escalation history." />
      <FilterChips value={status} onChange={setStatus} options={[{ value: "OPEN,IN_PROGRESS,ESCALATED", label: "Open" }, { value: "ESCALATED", label: "Escalated" }, { value: "RESOLVED", label: "Resolved" }, { value: "CLOSED", label: "Closed" }, { value: "", label: "All" }]} />
      <DataTable className="mt-4" rows={data?.items} rowKey={(t) => t.id} onRowClick={(t) => setOpen(t.id)} empty="No tickets" columns={[
        { key: "c", header: "Ticket", cell: (t) => <span className="font-mono text-xs">{t.code}</span> },
        { key: "s", header: "Subject", cell: (t) => <div><p className="font-medium">{t.subject}</p><p className="text-xs text-muted-foreground">{t.requesterName}{t.reservationCode ? ` · ${t.reservationCode}` : ""}</p></div> },
        { key: "k", header: "Category", cell: (t) => label(t.category), hideOnMobile: true },
        { key: "p", header: "Priority", cell: (t) => <StatusBadge status={t.priority} /> },
        { key: "a", header: "Handler", cell: (t) => t.assigneeName ?? "—", hideOnMobile: true },
        { key: "st", header: "Status", cell: (t) => <div className="flex items-center gap-1"><StatusBadge status={t.status} />{t.escalationLevel > 0 && <span className="text-xs text-rose-600">×{t.escalationLevel}</span>}</div> },
        { key: "u", header: "Updated", cell: (t) => ago(t.updatedAt), hideOnMobile: true },
      ]} />
      <Sheet open={open != null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader><SheetTitle>Ticket</SheetTitle></SheetHeader>
          <div className="px-4 pb-6">{open != null && <TicketThread id={open} staff handlers={data?.handlers ?? []} onChange={() => void mutate()} />}</div>
        </SheetContent>
      </Sheet>
    </Gate>
  );
}
