"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { ErrorState } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { FilterChips, SearchInput } from "@/components/console/toolbar";
import { NewReservationDialog } from "@/components/console/new-reservation";
import { fetcher } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, inr, label } from "@/lib/format";
import type { Paginated, Reservation } from "@/lib/types";

const STATUSES = [
  { value: "", label: "All" },
  { value: "CONFIRMED", label: "Confirmed" },
  { value: "CHECKED_IN", label: "In house" },
  { value: "CHECKED_OUT", label: "Checked out" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "NO_SHOW", label: "No-show" },
];

export default function ReservationsPage() {
  const router = useRouter();
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const params = new URLSearchParams({ page: String(page), pageSize: "20", ...(q ? { q } : {}), ...(status ? { status } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const { data, error, isLoading } = useSWR<Paginated<Reservation>>(`/reservations?${params}`, fetcher, { keepPreviousData: true });
  const pages = data ? Math.max(1, Math.ceil(data.total / 20)) : 1;

  return (
    <Gate perms={["reservations.read", "reservations.manage"]}>
      <PageHeader eyebrow="Front office" title="Reservations" description="Search, create and manage every booking."
        actions={can("reservations.manage") && <Button onClick={() => setCreating(true)}><Plus /> New reservation</Button>} />
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Code, guest name, email or mobile" className="lg:w-80" />
        <FilterChips options={STATUSES} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
        <div className="flex items-center gap-2 text-xs text-muted-foreground lg:ml-auto">
          Arrival <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36" /> – <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-36" />
        </div>
      </div>
      {error ? <ErrorState error={error} /> : (
        <DataTable
          rows={data?.items}
          loading={isLoading && !data}
          rowKey={(r) => r.id}
          onRowClick={(r) => router.push(`/console/reservations/${r.id}`)}
          empty="No reservations match"
          columns={[
            { key: "code", header: "Code", cell: (r) => <span className="font-mono text-xs">{r.code}</span> },
            { key: "guest", header: "Guest", cell: (r) => <div><p className="font-medium">{r.guestName}</p><p className="text-xs text-muted-foreground">{r.guestMobile}</p></div> },
            { key: "type", header: "Room", cell: (r) => <span>{r.typeName}{r.roomNumber && <span className="ml-1 text-muted-foreground">· {r.roomNumber}</span>}</span>, hideOnMobile: true },
            { key: "dates", header: "Stay", cell: (r) => <span className="whitespace-nowrap">{fmtDate(r.checkIn, "d MMM")} → {fmtDate(r.checkOut, "d MMM yy")}</span> },
            { key: "source", header: "Source", cell: (r) => <span className="text-xs">{label(r.source)}</span>, hideOnMobile: true },
            { key: "total", header: "Total", cell: (r) => <span className="tabular-nums">{inr(r.grandTotal)}</span>, hideOnMobile: true },
            { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
          ]}
        />
      )}
      {data && pages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">Page {page} of {pages} · {data.total} reservations</span>
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      )}
      <NewReservationDialog open={creating} onClose={() => setCreating(false)} />
    </Gate>
  );
}
