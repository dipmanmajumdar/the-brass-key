"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { KeyRound, LogOut, Receipt, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { ErrorState } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { DataTable, type Column } from "@/components/console/data-table";
import { CheckInDialog, WalkInDialog } from "@/components/console/checkin-dialogs";
import { StaySheet } from "@/components/console/stay-sheet";
import { api, fetcher } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";
import type { Reservation } from "@/lib/types";

type Row = Reservation & { roomStatus?: string | null; stayId?: string | null };
type Overview = { date: string; arrivals: Row[]; departures: Row[]; inHouse: Row[] };

export default function FrontDeskPage() {
  const { data, error, mutate } = useSWR<Overview>("/frontdesk/overview", fetcher, { refreshInterval: 30_000 });
  const [checkIn, setCheckIn] = useState<Row | null>(null);
  const [stayId, setStayId] = useState<string | null>(null);
  const [walkIn, setWalkIn] = useState(false);

  const noShow = async (r: Row) => {
    if (!confirm(`Mark ${r.guestName} (${r.code}) as a no-show?`)) return;
    try {
      await api(`/reservations/${r.id}/no-show`, { body: {} });
      toast.success("Marked as no-show");
      void mutate();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const guestCol: Column<Row> = {
    key: "guest", header: "Guest",
    cell: (r) => <div><Link href={`/console/reservations/${r.id}`} className="font-medium hover:underline">{r.guestName}</Link><p className="font-mono text-xs text-muted-foreground">{r.code}</p></div>,
  };
  const arrivalCols: Column<Row>[] = [
    guestCol,
    { key: "type", header: "Room type", cell: (r) => r.typeName, hideOnMobile: true },
    { key: "dates", header: "Stay", cell: (r) => <span className="text-sm">{fmtDate(r.checkIn, "d MMM")} → {fmtDate(r.checkOut, "d MMM")}{data && r.checkIn < data.date && <span className="ml-1.5 text-xs text-rose-600">overdue</span>}</span> },
    { key: "room", header: "Room", cell: (r) => (r.roomNumber ? <span>{r.roomNumber} {r.roomStatus && <StatusBadge status={r.roomStatus} className="ml-1" />}</span> : <span className="text-xs text-muted-foreground">Unassigned</span>) },
    { key: "dep", header: "Deposit", cell: (r) => (r.depositPaid >= r.depositRequired ? <StatusBadge status="PAID" /> : <span className="text-xs text-amber-700">{inr(r.depositRequired - r.depositPaid)} due</span>), hideOnMobile: true },
    {
      key: "act", header: "", className: "text-right",
      cell: (r) => (
        <div className="flex justify-end gap-1.5">
          {data && r.checkIn < data.date && <Button size="sm" variant="ghost" onClick={() => noShow(r)}>No-show</Button>}
          <Button size="sm" onClick={() => setCheckIn(r)}><KeyRound /> Check in</Button>
        </div>
      ),
    },
  ];
  const houseCols: Column<Row>[] = [
    guestCol,
    { key: "room", header: "Room", cell: (r) => <span className="font-display text-xl">{r.roomNumber}</span> },
    { key: "type", header: "Type", cell: (r) => r.typeName, hideOnMobile: true },
    { key: "out", header: "Departs", cell: (r) => <span>{fmtDate(r.checkOut, "EEE d MMM")}{data && r.checkOut <= data.date && <span className="ml-1.5 text-xs text-brass-deep">today</span>}</span> },
    { key: "pax", header: "Guests", cell: (r) => r.adults + r.children, hideOnMobile: true },
    {
      key: "act", header: "", className: "text-right",
      cell: (r) => (
        <Button size="sm" variant={data && r.checkOut <= data.date ? "default" : "outline"} onClick={() => r.stayId && setStayId(r.stayId)}>
          {data && r.checkOut <= data.date ? <><LogOut /> Check out</> : <><Receipt /> Folio</>}
        </Button>
      ),
    },
  ];

  return (
    <Gate perms={["frontdesk.operate"]}>
      <PageHeader eyebrow="Front office" title="Front desk" description="Arrivals, in-house guests and departures for today." actions={<Button onClick={() => setWalkIn(true)}><UserPlus /> Walk-in</Button>} />
      {error ? <ErrorState error={error} retry={() => mutate()} /> : (
        <Tabs defaultValue="arrivals">
          <TabsList>
            <TabsTrigger value="arrivals">Arrivals {data && <span className="ml-1 rounded-full bg-brass-soft px-1.5 text-[0.7rem]">{data.arrivals.length}</span>}</TabsTrigger>
            <TabsTrigger value="departures">Departures {data && <span className="ml-1 rounded-full bg-brass-soft px-1.5 text-[0.7rem]">{data.departures.length}</span>}</TabsTrigger>
            <TabsTrigger value="inhouse">In-house {data && <span className="ml-1 rounded-full bg-brass-soft px-1.5 text-[0.7rem]">{data.inHouse.length}</span>}</TabsTrigger>
          </TabsList>
          <TabsContent value="arrivals" className="mt-4"><DataTable rows={data?.arrivals} columns={arrivalCols} rowKey={(r) => r.id} empty="No arrivals pending today" /></TabsContent>
          <TabsContent value="departures" className="mt-4"><DataTable rows={data?.departures} columns={houseCols} rowKey={(r) => r.id} empty="No departures due today" /></TabsContent>
          <TabsContent value="inhouse" className="mt-4"><DataTable rows={data?.inHouse} columns={houseCols} rowKey={(r) => r.id} empty="No guests in house" /></TabsContent>
        </Tabs>
      )}
      <CheckInDialog reservation={checkIn} onClose={() => setCheckIn(null)} onDone={() => void mutate()} />
      <WalkInDialog open={walkIn} onClose={() => setWalkIn(false)} onDone={() => void mutate()} />
      <StaySheet stayId={stayId} onClose={() => setStayId(null)} onChanged={() => void mutate()} />
    </Gate>
  );
}
