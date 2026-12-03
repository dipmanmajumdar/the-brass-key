"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import useSWR from "swr";
import { ArrowLeft, BellRing, CalendarDays, FileText, LifeBuoy, Users, UtensilsCrossed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StatusBadge } from "@/components/shared/status-badge";
import { ErrorState, LoadingBlock } from "@/components/shared/states";
import { CancelDialog, DiningOrder, ModifyDialog, PayDialog, ReviewForm, ServiceRequestForm, type CancellationTerms } from "@/components/site/reservation-actions";
import { fetcher } from "@/lib/api";
import { ago, fmtDate, fmtDateTime, inr, label, plural } from "@/lib/format";
import type { Invoice, Payment, Refund, Reservation, RoomType } from "@/lib/types";

type Detail = {
  reservation: Reservation;
  roomType: RoomType;
  room: { number: string; floor: number } | null;
  stay: { id: string; checkInAt: string; checkOutAt: string | null; status: string } | null;
  invoice: Invoice | null;
  offer: { code: string; name: string } | null;
  payments: Payment[];
  refunds: Refund[];
  paid: number;
  refunded: number;
  history: { id: number; action: string; reason: string; actorName: string | null; createdAt: string }[];
  review: { rating: number; title: string; status: string } | null;
  cancellation: CancellationTerms | null;
};
type SR = { id: number; code: string; stayId: string; label: string; status: string; description: string; createdAt: string; charge: number };

export default function GuestReservationPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, mutate } = useSWR<Detail>(`/reservations/${id}`, fetcher);
  const inHouse = data?.reservation.status === "CHECKED_IN";
  const { data: requests, mutate: mutateRequests } = useSWR<{ items: SR[] }>(inHouse ? "/services/mine" : null, fetcher);

  if (error) return <ErrorState error={error} />;
  if (!data) return <LoadingBlock rows={5} />;
  const { reservation: r, roomType: t } = data;
  const depositDue = Math.max(0, r.depositRequired - r.depositPaid);
  const refresh = () => void mutate();
  const myRequests = requests?.items.filter((s) => s.stayId === data.stay?.id) ?? [];

  return (
    <div className="grid gap-8">
      <Link href="/account" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-ink"><ArrowLeft className="size-4" /> All stays</Link>

      <section className="surface overflow-hidden">
        <div className="grid md:grid-cols-[18rem_1fr]">
          <div className="relative h-48 md:h-full"><Image src={t.images[0]} alt={t.name} fill sizes="18rem" className="object-cover" /></div>
          <div className="p-6 sm:p-8">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={r.status} />
              <span className="font-mono text-xs text-muted-foreground">{r.code}</span>
            </div>
            <h1 className="display mt-3 text-4xl text-ink">{t.name}</h1>
            <div className="mt-4 grid gap-2 text-sm text-foreground/80 sm:grid-cols-2">
              <p className="flex items-center gap-2"><CalendarDays className="size-4 text-brass-deep" /> {fmtDate(r.checkIn, "EEE d MMM")} → {fmtDate(r.checkOut, "EEE d MMM yyyy")} · {plural(r.nights, "night")}</p>
              <p className="flex items-center gap-2"><Users className="size-4 text-brass-deep" /> {plural(r.adults, "adult")}{r.children ? `, ${plural(r.children, "child", "children")}` : ""}</p>
              <p>Rate: {r.ratePlan === "FLEXIBLE" ? "Flexible" : "Prepaid, non-refundable"}{data.offer ? ` · ${data.offer.name}` : ""}</p>
              <p>{data.room ? `Room ${data.room.number}, floor ${data.room.floor}` : "Room assigned on arrival"}</p>
            </div>
            {r.specialRequests && <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2 text-sm"><span className="font-medium">Requests:</span> {r.specialRequests}</p>}
            {r.status === "CANCELLED" && <p className="mt-3 text-sm text-muted-foreground">Cancelled — “{r.cancellationReason}”{r.cancellationFee > 0 ? ` · charge ${inr(r.cancellationFee)}` : ""}</p>}
            {r.status === "CONFIRMED" && (
              <div className="mt-6 flex flex-wrap gap-2">
                {depositDue > 0 && (
                  <PayDialog path={`/reservations/${r.id}/pay`} amount={depositDue} title="Pay your deposit" onDone={refresh} trigger={<Button variant="brass" size="pill">Pay deposit {inr(depositDue)}</Button>} />
                )}
                <ModifyDialog reservation={r} onDone={refresh} trigger={<Button variant="outline" size="pill">Change dates or guests</Button>} />
                <CancelDialog reservationId={r.id} terms={data.cancellation} onDone={refresh} trigger={<Button variant="ghost" size="pill" className="text-destructive">Cancel</Button>} />
              </div>
            )}
          </div>
        </div>
      </section>

      {inHouse && data.stay && (
        <section className="surface p-6 sm:p-8">
          <p className="eyebrow mb-2">During your stay</p>
          <h2 className="font-display text-3xl text-ink">How can we help?</h2>
          <Tabs defaultValue="request" className="mt-5">
            <TabsList>
              <TabsTrigger value="request"><BellRing /> Requests</TabsTrigger>
              <TabsTrigger value="dining"><UtensilsCrossed /> In-room dining</TabsTrigger>
            </TabsList>
            <TabsContent value="request" className="mt-5 grid gap-6">
              <ServiceRequestForm reservationId={r.id} onDone={() => void mutateRequests()} />
              {myRequests.length > 0 && (
                <ul className="divide-y rounded-xl border">
                  {myRequests.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                      <span className="font-medium">{s.label}</span>
                      <StatusBadge status={s.status} />
                      {s.charge > 0 && <span className="text-xs text-muted-foreground">{inr(s.charge)} to room</span>}
                      <span className="ml-auto text-xs text-muted-foreground">{s.code} · {ago(s.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </TabsContent>
            <TabsContent value="dining" className="mt-5">
              <DiningOrder reservationId={r.id} onDone={refresh} />
            </TabsContent>
          </Tabs>
        </section>
      )}

      <div className="grid gap-8 lg:grid-cols-2">
        <section className="surface p-6">
          <h2 className="font-display text-2xl text-ink">Charges</h2>
          <div className="mt-4 grid gap-2 text-sm">
            <Row l={`Room (${plural(r.nights, "night")})`} v={inr(r.roomTotal, true)} />
            {r.extraPersonTotal > 0 && <Row l="Extra adult" v={inr(r.extraPersonTotal, true)} />}
            {r.discountTotal > 0 && <Row l="Discounts" v={`− ${inr(r.discountTotal, true)}`} className="text-patina" />}
            <Row l="Taxes (GST)" v={inr(r.taxTotal, true)} className="text-muted-foreground" />
            <div className="h-px bg-border" />
            <Row l="Reservation total" v={inr(r.grandTotal, true)} className="font-semibold text-ink" />
            <Row l="Paid" v={inr(data.paid, true)} />
            {data.refunded > 0 && <Row l="Refunded" v={inr(data.refunded, true)} />}
          </div>
          {data.invoice && data.invoice.status !== "DRAFT" && (
            <Button asChild variant="outline" size="pill" className="mt-5"><Link href={`/invoice/${data.invoice.id}`}><FileText /> View invoice {data.invoice.number}</Link></Button>
          )}
          {inHouse && <p className="mt-4 text-xs text-muted-foreground">Dining and services you order are added to your final bill at check-out.</p>}
        </section>

        <section className="surface p-6">
          <h2 className="font-display text-2xl text-ink">Payments & refunds</h2>
          {!data.payments.length && !data.refunds.length ? (
            <p className="mt-4 text-sm text-muted-foreground">No payments yet.</p>
          ) : (
            <ul className="mt-4 divide-y text-sm">
              {data.payments.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2 py-2.5">
                  <span>{label(p.purpose)} · {p.instrument}</span>
                  <StatusBadge status={p.status} />
                  <span className="ml-auto tabular-nums">{inr(p.amount, true)}</span>
                  {p.failureReason && <span className="w-full text-xs text-destructive">{p.failureReason}</span>}
                </li>
              ))}
              {data.refunds.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2 py-2.5">
                  <span>Refund · {label(x.refundType)}</span>
                  <StatusBadge status={x.status} />
                  <span className="ml-auto text-patina tabular-nums">{inr(x.amount, true)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {r.status === "CHECKED_OUT" && (
        <section className="surface p-6 sm:p-8">
          <h2 className="font-display text-3xl text-ink">How was your stay?</h2>
          {data.review ? (
            <p className="mt-3 text-sm text-muted-foreground">You rated this stay {data.review.rating}/5 — “{data.review.title}”. Status: {label(data.review.status)}.</p>
          ) : (
            <div className="mt-5"><ReviewForm reservationId={r.id} onDone={refresh} /></div>
          )}
        </section>
      )}

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_18rem]">
        <div className="surface p-6">
          <h2 className="font-display text-2xl text-ink">Booking history</h2>
          <ol className="mt-4 grid gap-4 border-l pl-5">
            {data.history.map((h) => (
              <li key={h.id} className="relative text-sm">
                <span className="absolute top-1.5 -left-[1.6rem] size-2 rounded-full bg-brass" />
                <p className="font-medium">{label(h.action)}{h.reason ? ` — ${h.reason}` : ""}</p>
                <p className="text-xs text-muted-foreground">{fmtDateTime(h.createdAt)}{h.actorName ? ` · ${h.actorName}` : ""}</p>
              </li>
            ))}
          </ol>
        </div>
        <div className="surface flex flex-col gap-3 p-6">
          <LifeBuoy className="size-5 text-brass-deep" />
          <p className="font-medium">Something not right?</p>
          <p className="text-sm text-muted-foreground">Raise a complaint and track it until it’s resolved.</p>
          <Button asChild variant="outline" size="pill" className="self-start"><Link href={`/account/support?reservation=${r.id}`}>Contact support</Link></Button>
        </div>
      </section>
    </div>
  );
}

function Row({ l, v, className }: { l: string; v: string; className?: string }) {
  return <div className={`flex justify-between gap-4 ${className ?? ""}`}><span>{l}</span><span className="tabular-nums">{v}</span></div>;
}
