"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { LogOut, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PaymentForm, type PaymentInput } from "@/components/shared/payment-form";
import { StatusBadge } from "@/components/shared/status-badge";
import { LoadingBlock, Spinner } from "@/components/shared/states";
import { cleanPayment } from "@/components/site/reservation-actions";
import { api, ApiError, fetcher } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, fmtDateTime, inr, label } from "@/lib/format";
import type { Invoice, Payment, Reservation } from "@/lib/types";

type StayDetail = {
  stay: { id: string; checkInAt: string; expectedCheckOut: string; checkOutAt: string | null; status: string; idVerified: string; remarks: string };
  reservation: Reservation;
  guest: { id: string; fullName: string; email: string; mobile: string };
  room: { number: string };
  roomType: { name: string };
  folio: { id: number; category: string; description: string; quantity: number; unitPrice: number; amount: number; voided: boolean; sourceType: string; createdAt: string }[];
  openOrders: { id: number; code: string; status: string }[];
  invoice: Invoice | null;
  payments: Payment[];
  lateCheckout: boolean;
};

/** Guest folio: charges, live draft invoice and check-out (FR 1.11, 1.12). */
export function StaySheet({ stayId, onClose, onChanged }: { stayId: string | null; onClose: () => void; onChanged: () => void }) {
  const { can } = useAuth();
  const { data, mutate } = useSWR<StayDetail>(stayId ? `/frontdesk/stays/${stayId}` : null, fetcher);
  const [charge, setCharge] = useState({ category: "EXTRA", description: "", quantity: 1, unitPrice: "" });
  const [late, setLate] = useState<boolean | null>(null);
  const [due, setDue] = useState<Invoice | null>(null);
  const [payment, setPayment] = useState<PaymentInput>({ method: "CARD" });
  const [busy, setBusy] = useState(false);

  const reset = () => { setDue(null); setLate(null); setPayment({ method: "CARD" }); };
  const refresh = () => { void mutate(); onChanged(); };

  const postCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api(`/frontdesk/stays/${stayId}/charges`, { body: { ...charge, unitPrice: Number(charge.unitPrice) } });
      toast.success("Charge posted to folio");
      setCharge({ category: "EXTRA", description: "", quantity: 1, unitPrice: "" });
      setDue(null);
      refresh();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const voidCharge = async (id: number) => {
    try {
      await api(`/frontdesk/charges/${id}/void`, { body: {} });
      toast.success("Charge voided");
      refresh();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const checkOut = async () => {
    if (!data) return;
    setBusy(true);
    const applyLateCheckout = late ?? data.lateCheckout;
    try {
      const res = await api<{ invoice: Invoice }>(`/frontdesk/stays/${stayId}/check-out`, { body: { applyLateCheckout, ...(due ? { payment: cleanPayment(payment) } : {}) } });
      toast.success(`Checked out. Invoice ${res.invoice.number} issued.`);
      reset();
      refresh();
    } catch (err) {
      const e2 = err as ApiError;
      if (e2.status === 422 && e2.details?.invoice) {
        setDue(e2.details.invoice as Invoice);
        toast.info("Collect the outstanding balance to complete check-out");
      } else toast.error(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const inv = due ?? data?.invoice;
  return (
    <Sheet open={!!stayId} onOpenChange={(o) => { if (!o) { reset(); onClose(); } }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle className="font-display text-3xl font-normal">{data ? `Room ${data.room.number} · ${data.guest.fullName}` : "Folio"}</SheetTitle>
          {data && <SheetDescription>{data.roomType.name} · {data.reservation.code} · arrived {fmtDateTime(data.stay.checkInAt)} · due out {fmtDate(data.stay.expectedCheckOut)}</SheetDescription>}
        </SheetHeader>
        {!data ? <div className="p-4"><LoadingBlock /></div> : (
          <div className="grid gap-6 px-4 pb-8">
            <div className="flex flex-wrap gap-2 text-xs">
              <StatusBadge status={data.stay.status} />
              <span className="rounded-full bg-muted px-2.5 py-0.5">ID {data.stay.idVerified}</span>
              <span className="rounded-full bg-muted px-2.5 py-0.5">{data.guest.mobile}</span>
            </div>

            {data.stay.status === "ACTIVE" && can("billing.manage") && (
              <form onSubmit={postCharge} className="grid gap-2 rounded-2xl border p-3">
                <p className="text-sm font-medium">Post a charge</p>
                <div className="grid grid-cols-[8rem_1fr] gap-2">
                  <Select value={charge.category} onValueChange={(category) => setCharge((c) => ({ ...c, category }))}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>{["EXTRA", "SERVICE", "FOOD", "ADJUSTMENT"].map((c) => <SelectItem key={c} value={c}>{label(c)}</SelectItem>)}</SelectContent>
                  </Select>
                  <Input placeholder="Description (e.g. Laundry)" value={charge.description} onChange={(e) => setCharge((c) => ({ ...c, description: e.target.value }))} required minLength={2} />
                </div>
                <div className="grid grid-cols-[5rem_1fr_auto] gap-2">
                  <Input type="number" min={1} value={charge.quantity} onChange={(e) => setCharge((c) => ({ ...c, quantity: Number(e.target.value) }))} aria-label="Quantity" />
                  <Input type="number" step="0.01" placeholder={charge.category === "ADJUSTMENT" ? "Amount (negative for credit)" : "Unit price ₹"} value={charge.unitPrice} onChange={(e) => setCharge((c) => ({ ...c, unitPrice: e.target.value }))} required />
                  <Button type="submit" variant="outline"><Plus /> Post</Button>
                </div>
              </form>
            )}

            {data.folio.length > 0 && (
              <div>
                <p className="mb-2 text-sm font-medium">Folio charges</p>
                <ul className="divide-y rounded-2xl border text-sm">
                  {data.folio.map((f) => (
                    <li key={f.id} className={`flex items-center gap-3 px-3 py-2 ${f.voided ? "text-muted-foreground line-through" : ""}`}>
                      <span className="flex-1">{f.description}<span className="ml-2 text-xs text-muted-foreground">{label(f.category)} · {f.quantity} × {inr(f.unitPrice)}</span></span>
                      <span className="tabular-nums">{inr(f.amount, true)}</span>
                      {!f.voided && data.stay.status === "ACTIVE" && f.sourceType === "MANUAL" && can("billing.manage") && (
                        <Button size="icon-xs" variant="ghost" onClick={() => voidCharge(f.id)} aria-label="Void charge"><Trash2 /></Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {inv && (
              <div className="rounded-2xl bg-muted/50 p-4 text-sm">
                <div className="mb-2 flex items-center justify-between">
                  <p className="font-medium">{due ? "Final bill" : inv.status === "DRAFT" ? "Bill so far (draft)" : `Invoice ${inv.number}`}</p>
                  <StatusBadge status={inv.status} />
                </div>
                <ul className="grid gap-1">
                  {inv.lines.map((l, i) => <li key={i} className="flex justify-between gap-3"><span>{l.description} {l.quantity > 1 && <span className="text-muted-foreground">× {l.quantity}</span>}</span><span className="tabular-nums">{inr(l.amount, true)}</span></li>)}
                  {inv.discount > 0 && <li className="flex justify-between text-patina"><span>Discounts</span><span>− {inr(inv.discount, true)}</span></li>}
                  {inv.taxLines.map((t) => <li key={t.code + t.rate} className="flex justify-between text-muted-foreground"><span>{t.name}</span><span className="tabular-nums">{inr(t.amount, true)}</span></li>)}
                </ul>
                <div className="my-2 h-px bg-border" />
                <div className="flex justify-between font-semibold"><span>Total</span><span>{inr(inv.total, true)}</span></div>
                <div className="flex justify-between"><span>Paid</span><span>{inr(inv.amountPaid, true)}</span></div>
                <div className="flex justify-between font-semibold text-brass-deep"><span>Balance</span><span>{inr(inv.balance, true)}</span></div>
                {inv.status !== "DRAFT" && <Button asChild size="sm" variant="outline" className="mt-3"><Link href={`/invoice/${inv.id}`}>Open printable invoice</Link></Button>}
              </div>
            )}

            {data.stay.status === "ACTIVE" && can("frontdesk.operate") && (
              <div className="grid gap-3 rounded-2xl border border-brass/30 p-4">
                <p className="font-medium">Check-out</p>
                {data.openOrders.length > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{data.openOrders.length} restaurant order(s) still open ({data.openOrders.map((o) => o.code).join(", ")}). Close them first.</p>}
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={late ?? data.lateCheckout} onCheckedChange={(v) => { setLate(v === true); setDue(null); }} />
                  Apply late check-out fee {data.lateCheckout && <span className="text-xs text-amber-700">(departure is after the standard time)</span>}
                </label>
                {due && due.balance > 0 && <PaymentForm value={payment} onChange={setPayment} allowCash />}
                <Button onClick={checkOut} disabled={busy}>{busy ? <Spinner /> : <LogOut />} {due && due.balance > 0 ? `Collect ${inr(due.balance, true)} & check out` : "Settle bill & check out"}</Button>
              </div>
            )}

            {data.payments.length > 0 && (
              <div>
                <p className="mb-2 text-sm font-medium">Payments on this reservation</p>
                <ul className="divide-y rounded-2xl border text-sm">
                  {data.payments.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <span>{label(p.purpose)} · {p.instrument}</span><StatusBadge status={p.status} />
                      <span className="ml-auto tabular-nums">{inr(p.amount, true)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
