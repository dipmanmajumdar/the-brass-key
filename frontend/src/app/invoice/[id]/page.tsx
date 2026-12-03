"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import useSWR from "swr";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { KeyMark } from "@/components/shared/logo";
import { RequireAuth } from "@/components/shared/require-auth";
import { StatusBadge } from "@/components/shared/status-badge";
import { ErrorState, LoadingBlock } from "@/components/shared/states";
import { fetcher } from "@/lib/api";
import { fmtDate, fmtDateTime, inr, label } from "@/lib/format";
import type { Invoice, Payment, Refund } from "@/lib/types";

type Data = {
  invoice: Invoice;
  reservation: { code: string; checkIn: string; checkOut: string; adults: number; children: number };
  stay: { checkInAt: string; checkOutAt: string | null };
  room: { number: string };
  guest: { fullName: string; email: string; mobile: string; address: string };
  payments: Payment[];
  refunds: Refund[];
  hotel: { name: string; address: string; phone: string; email: string; gstin: string };
};

function InvoiceView() {
  const { id } = useParams<{ id: string }>();
  const { data, error } = useSWR<Data>(`/billing/invoices/${id}`, fetcher);
  if (error) return <div className="p-10"><ErrorState error={error} /></div>;
  if (!data) return <div className="mx-auto max-w-3xl p-10"><LoadingBlock /></div>;
  const { invoice: inv, hotel } = data;
  return (
    <div className="min-h-dvh bg-muted/40 px-4 py-10 print:bg-white print:p-0">
      <div className="no-print mx-auto mb-5 flex max-w-3xl justify-between">
        <Button variant="ghost" size="pill" onClick={() => history.back()}><ArrowLeft /> Back</Button>
        <Button size="pill" onClick={() => window.print()}><Printer /> Print / Save PDF</Button>
      </div>
      <article className="mx-auto max-w-3xl rounded-3xl bg-white p-8 shadow-sm sm:p-12 print:rounded-none print:shadow-none">
        <header className="flex flex-col justify-between gap-6 sm:flex-row">
          <div className="flex items-start gap-3">
            <span className="flex size-11 items-center justify-center rounded-full bg-gradient-to-br from-brass to-brass-deep text-white"><KeyMark className="size-6" /></span>
            <div>
              <p className="font-display text-2xl font-semibold">{hotel.name}</p>
              <p className="max-w-xs text-xs text-muted-foreground">{hotel.address}<br />{hotel.phone} · {hotel.email}<br />GSTIN {hotel.gstin}</p>
            </div>
          </div>
          <div className="sm:text-right">
            <p className="eyebrow">Tax invoice</p>
            <p className="mt-1 font-mono text-lg">{inv.number}</p>
            <p className="text-xs text-muted-foreground">Issued {fmtDateTime(inv.issuedAt ?? inv.createdAt)}</p>
            <div className="mt-2"><StatusBadge status={inv.status} /></div>
          </div>
        </header>
        <div className="brass-rule my-8" />
        <section className="grid gap-6 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs tracking-wider text-muted-foreground uppercase">Billed to</p>
            <p className="mt-1 font-medium">{data.guest.fullName}</p>
            <p className="text-muted-foreground">{data.guest.address}<br />{data.guest.email} · {data.guest.mobile}</p>
          </div>
          <div className="sm:text-right">
            <p className="text-xs tracking-wider text-muted-foreground uppercase">Stay</p>
            <p className="mt-1">Room {data.room.number} · Reservation {data.reservation.code}</p>
            <p className="text-muted-foreground">Arrived {fmtDateTime(data.stay.checkInAt)}<br />Departed {data.stay.checkOutAt ? fmtDateTime(data.stay.checkOutAt) : fmtDate(data.reservation.checkOut)}</p>
          </div>
        </section>
        <table className="mt-8 w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs tracking-wider text-muted-foreground uppercase">
              <th className="py-2 font-medium">Description</th><th className="py-2 text-right font-medium">Qty</th><th className="py-2 text-right font-medium">Rate</th><th className="py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {inv.lines.map((l, i) => (
              <tr key={i} className="border-b border-dashed">
                <td className="py-2.5">{l.description}<span className="ml-2 text-xs text-muted-foreground">{label(l.category)}</span></td>
                <td className="py-2.5 text-right tabular-nums">{l.quantity}</td>
                <td className="py-2.5 text-right tabular-nums">{inr(l.unitPrice, true)}</td>
                <td className="py-2.5 text-right tabular-nums">{inr(l.amount, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <section className="mt-6 ml-auto grid max-w-xs gap-1.5 text-sm">
          <Row l="Subtotal" v={inr(inv.subtotal, true)} />
          {inv.discount > 0 && <Row l="Discounts" v={`− ${inr(inv.discount, true)}`} />}
          {inv.taxLines.map((t) => <Row key={t.code + t.rate} l={`${t.name} (${t.rate}%) on ${inr(t.base)}`} v={inr(t.amount, true)} muted />)}
          <div className="my-1 h-px bg-border" />
          <Row l="Total" v={inr(inv.total, true)} strong />
          <Row l="Paid" v={`− ${inr(inv.amountPaid, true)}`} />
          {inv.amountRefunded > 0 && <Row l="Refunded" v={inr(inv.amountRefunded, true)} />}
          <Row l="Balance" v={inr(inv.balance, true)} strong />
        </section>
        {data.payments.length > 0 && (
          <section className="mt-8 text-xs text-muted-foreground">
            <p className="mb-1 font-medium text-foreground">Payments received</p>
            {data.payments.map((p) => <p key={p.id}>{fmtDateTime(p.createdAt)} · {label(p.purpose)} · {p.instrument} · {p.reference} · {inr(p.amount, true)}</p>)}
          </section>
        )}
        <p className="mt-10 text-center text-xs text-muted-foreground">Thank you for staying at {hotel.name}. This is a computer-generated invoice.</p>
      </article>
      <p className="no-print mt-4 text-center text-xs text-muted-foreground"><Link href="/account" className="underline">Back to my stays</Link></p>
    </div>
  );
}

function Row({ l, v, strong, muted }: { l: string; v: string; strong?: boolean; muted?: boolean }) {
  return <div className={`flex justify-between gap-4 ${strong ? "font-semibold" : ""} ${muted ? "text-muted-foreground" : ""}`}><span>{l}</span><span className="tabular-nums">{v}</span></div>;
}

export default function InvoicePage() {
  return <RequireAuth><InvoiceView /></RequireAuth>;
}
