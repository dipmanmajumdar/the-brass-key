"use client";

import Link from "next/link";
import { useState } from "react";
import { useParams } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { ArrowLeft, BedDouble, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { ErrorState, LoadingBlock } from "@/components/shared/states";
import { CancelDialog, ModifyDialog, PayDialog, type CancellationTerms } from "@/components/site/reservation-actions";
import { Gate } from "@/components/console/gate";
import { StaySheet } from "@/components/console/stay-sheet";
import { api, fetcher } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, fmtDateTime, inr, label, plural } from "@/lib/format";
import type { Invoice, Payment, Refund, Reservation, RoomType } from "@/lib/types";

type Detail = {
  reservation: Reservation; roomType: RoomType; room: { id: number; number: string } | null; guest: { id: string; fullName: string; email: string; mobile: string };
  stay: { id: string; status: string } | null; invoice: Invoice | null; offer: { code: string; name: string } | null; payments: Payment[]; refunds: Refund[];
  paid: number; refunded: number; history: { id: number; action: string; reason: string; actorName: string | null; createdAt: string; previous: unknown; next: unknown }[]; cancellation: CancellationTerms | null;
};

export default function ConsoleReservationPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const { data, error, mutate } = useSWR<Detail>(`/reservations/${id}`, fetcher);
  const { data: free } = useSWR<{ items: { id: number; number: string; status: string }[] }>(data?.reservation.status === "CONFIRMED" && can("frontdesk.operate") ? `/reservations/${id}/free-rooms` : null, fetcher);
  const [stayId, setStayId] = useState<string | null>(null);
  if (error) return <ErrorState error={error} />;
  if (!data) return <LoadingBlock rows={6} />;
  const r = data.reservation;
  const refresh = () => void mutate();
  const due = Math.max(0, r.depositRequired - r.depositPaid);

  const assign = async (roomId: string) => {
    try {
      await api(`/reservations/${r.id}/assign-room`, { body: { roomId: roomId === "none" ? null : Number(roomId) } });
      toast.success(roomId === "none" ? "Room unassigned" : "Room assigned");
      refresh();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  return (
    <Gate perms={["reservations.read", "reservations.manage", "frontdesk.operate"]}>
      <Link href="/console/reservations" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-ink"><ArrowLeft className="size-4" /> Reservations</Link>
      <PageHeader eyebrow={`Reservation ${r.code}`} title={data.guest.fullName}
        description={<span className="flex flex-wrap items-center gap-2"><StatusBadge status={r.status} /> {data.roomType.name} · {fmtDate(r.checkIn, "EEE d MMM")} → {fmtDate(r.checkOut, "EEE d MMM yyyy")} · {plural(r.nights, "night")} · {label(r.source)}</span>}
        actions={
          <>
            {data.stay && <Button variant="outline" onClick={() => setStayId(data.stay!.id)}><Receipt /> Folio & billing</Button>}
            {r.status === "CONFIRMED" && can("reservations.manage") && (
              <>
                {due > 0 && can("payments.process") && <PayDialog path={`/reservations/${r.id}/pay`} amount={due} title="Record deposit" allowCash onDone={refresh} trigger={<Button variant="brass">Collect deposit {inr(due)}</Button>} />}
                <ModifyDialog reservation={r} onDone={refresh} trigger={<Button variant="outline">Modify</Button>} />
                <CancelDialog reservationId={r.id} terms={data.cancellation} onDone={refresh} trigger={<Button variant="destructive">Cancel</Button>} />
              </>
            )}
          </>
        }
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="surface p-5">
          <h2 className="font-display text-2xl text-ink">Guest</h2>
          <p className="mt-2 text-sm">{data.guest.email}<br />{data.guest.mobile}</p>
          {can("guests.read") && <Button asChild size="sm" variant="outline" className="mt-3"><Link href={`/console/guests?open=${data.guest.id}`}>Guest record</Link></Button>}
          <div className="my-4 h-px bg-border" />
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-muted-foreground">Guests</dt><dd>{plural(r.adults, "adult")}{r.children ? `, ${r.children} child` : ""}</dd>
            <dt className="text-muted-foreground">Rate plan</dt><dd>{label(r.ratePlan)}</dd>
            <dt className="text-muted-foreground">Offer</dt><dd>{data.offer ? `${data.offer.code}` : "—"}</dd>
            <dt className="text-muted-foreground">Booked</dt><dd>{fmtDateTime(r.createdAt)}</dd>
          </dl>
          {r.specialRequests && <p className="mt-3 rounded-xl bg-brass-soft/50 px-3 py-2 text-sm">“{r.specialRequests}”</p>}
        </section>

        <section className="surface p-5">
          <h2 className="flex items-center gap-2 font-display text-2xl text-ink"><BedDouble className="size-5 text-brass-deep" /> Room</h2>
          <p className="mt-2 font-display text-4xl text-ink">{data.room ? data.room.number : "—"}</p>
          <p className="text-sm text-muted-foreground">{data.room ? data.roomType.name : "Not yet assigned"}</p>
          {r.status === "CONFIRMED" && can("frontdesk.operate") && (
            <div className="mt-4 grid gap-1.5">
              <p className="text-xs text-muted-foreground">Assign a room free for the whole stay</p>
              <Select value={data.room ? String(data.room.id) : "none"} onValueChange={assign}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Unassigned</SelectItem>
                  {data.room && <SelectItem value={String(data.room.id)}>Room {data.room.number} (current)</SelectItem>}
                  {free?.items.filter((f) => f.id !== data.room?.id).map((f) => <SelectItem key={f.id} value={String(f.id)}>Room {f.number} · {label(f.status)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
        </section>

        <section className="surface p-5">
          <h2 className="font-display text-2xl text-ink">Money</h2>
          <dl className="mt-3 grid grid-cols-2 gap-y-1.5 text-sm">
            <dt>Room</dt><dd className="text-right tabular-nums">{inr(r.roomTotal, true)}</dd>
            {r.extraPersonTotal > 0 && <><dt>Extra adult</dt><dd className="text-right tabular-nums">{inr(r.extraPersonTotal, true)}</dd></>}
            {r.discountTotal > 0 && <><dt className="text-patina">Discounts</dt><dd className="text-right text-patina tabular-nums">− {inr(r.discountTotal, true)}</dd></>}
            <dt className="text-muted-foreground">Taxes</dt><dd className="text-right text-muted-foreground tabular-nums">{inr(r.taxTotal, true)}</dd>
            <dt className="font-semibold">Total</dt><dd className="text-right font-semibold tabular-nums">{inr(r.grandTotal, true)}</dd>
            <dt>Deposit required</dt><dd className="text-right tabular-nums">{inr(r.depositRequired, true)}</dd>
            <dt>Received</dt><dd className="text-right tabular-nums">{inr(data.paid, true)}</dd>
            {data.refunded > 0 && <><dt>Refunded</dt><dd className="text-right tabular-nums">{inr(data.refunded, true)}</dd></>}
            {r.cancellationFee > 0 && <><dt>Cancellation fee</dt><dd className="text-right tabular-nums">{inr(r.cancellationFee, true)}</dd></>}
          </dl>
          {data.invoice && data.invoice.status !== "DRAFT" && <Button asChild size="sm" variant="outline" className="mt-4"><Link href={`/invoice/${data.invoice.id}`}>Invoice {data.invoice.number}</Link></Button>}
        </section>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="surface p-5">
          <h2 className="font-display text-2xl text-ink">Payments & refunds</h2>
          <ul className="mt-3 divide-y text-sm">
            {data.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 py-2.5">
                <span className="font-mono text-xs">{p.reference}</span> {label(p.purpose)} · {p.instrument} <StatusBadge status={p.status} />
                <span className="ml-auto tabular-nums">{inr(p.amount, true)}</span>
                {p.failureReason && <span className="w-full text-xs text-destructive">{p.failureReason}</span>}
              </li>
            ))}
            {data.refunds.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 py-2.5">
                <span className="font-mono text-xs">{x.reference}</span> Refund · {label(x.refundType)} <StatusBadge status={x.status} />
                <span className="ml-auto text-patina tabular-nums">{inr(x.amount, true)}</span>
              </li>
            ))}
            {!data.payments.length && !data.refunds.length && <li className="py-3 text-muted-foreground">No transactions.</li>}
          </ul>
        </section>
        <section className="surface p-5">
          <h2 className="font-display text-2xl text-ink">History</h2>
          <ol className="mt-3 grid gap-3 border-l pl-5">
            {data.history.map((h) => (
              <li key={h.id} className="relative text-sm">
                <span className="absolute top-1.5 -left-[1.6rem] size-2 rounded-full bg-brass" />
                <p className="font-medium">{label(h.action)}{h.reason ? ` — ${h.reason}` : ""}</p>
                {h.action === "MODIFIED" && h.previous != null && h.next != null && (
                  <p className="text-xs text-muted-foreground">
                    {(h.previous as Reservation).checkIn} → {(h.previous as Reservation).checkOut}, {inr((h.previous as Reservation).grandTotal)} ⟶ {(h.next as Reservation).checkIn} → {(h.next as Reservation).checkOut}, {inr((h.next as Reservation).grandTotal)}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">{fmtDateTime(h.createdAt)}{h.actorName ? ` · ${h.actorName}` : ""}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>
      <StaySheet stayId={stayId} onClose={() => setStayId(null)} onChanged={refresh} />
    </Gate>
  );
}
