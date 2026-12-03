"use client";

import { useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { Minus, Plus, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/shared/field";
import { PaymentForm, emptyPayment, type PaymentInput } from "@/components/shared/payment-form";
import { PriceBreakdown } from "@/components/shared/price-breakdown";
import { Spinner } from "@/components/shared/states";
import { useQuote } from "@/hooks/use-quote";
import { api, fetcher } from "@/lib/api";
import { SERVICE_TYPES } from "@/lib/constants";
import { addDays, hotelToday, inr } from "@/lib/format";
import type { MenuItem, Reservation } from "@/lib/types";
import { cn } from "@/lib/utils";

type Done = () => void;

export const cleanPayment = (p: PaymentInput) => ({ ...p, cardNumber: p.cardNumber?.replace(/\s/g, ""), idempotencyKey: crypto.randomUUID() });

/* ───────────── Pay deposit / balance ───────────── */

export function PayDialog({ path, amount, title, onDone, allowCash = false, trigger }: { path: string; amount: number; title: string; onDone: Done; allowCash?: boolean; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [payment, setPayment] = useState<PaymentInput>(allowCash ? { method: "CASH" } : emptyPayment);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(path, { body: { ...cleanPayment(payment), amount } });
      toast.success(`Payment of ${inr(amount)} received`);
      setOpen(false);
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>Amount due: <span className="font-semibold text-ink">{inr(amount, true)}</span></DialogDescription>
          </DialogHeader>
          <div className="my-5"><PaymentForm value={payment} onChange={setPayment} allowCash={allowCash} /></div>
          <DialogFooter>
            <Button type="submit" disabled={busy} className="w-full sm:w-auto">{busy && <Spinner />} Pay {inr(amount, true)}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ───────────── Modify ───────────── */

export function ModifyDialog({ reservation, onDone, trigger }: { reservation: Reservation; onDone: Done; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [checkIn, setCheckIn] = useState(reservation.checkIn);
  const [checkOut, setCheckOut] = useState(reservation.checkOut);
  const [adults, setAdults] = useState(reservation.adults);
  const [children, setChildren] = useState(reservation.children);
  const [requests, setRequests] = useState(reservation.specialRequests);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const stayChanged = checkIn !== reservation.checkIn || checkOut !== reservation.checkOut || adults !== reservation.adults || children !== reservation.children;
  const { quote, error } = useQuote(open && stayChanged ? { roomTypeId: reservation.roomTypeId, checkIn, checkOut, adults, children, ratePlan: reservation.ratePlan } : null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/reservations/${reservation.id}`, { method: "PATCH", body: { checkIn, checkOut, adults, children, specialRequests: requests, reason } });
      toast.success("Reservation updated");
      setOpen(false);
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Change reservation</DialogTitle>
            <DialogDescription>Availability and price are re-checked live. Your previous details are kept in the booking history.</DialogDescription>
          </DialogHeader>
          <div className="my-5 grid grid-cols-2 gap-3">
            <Field label="Check in">{(id) => <Input id={id} type="date" min={hotelToday()} value={checkIn} onChange={(e) => { setCheckIn(e.target.value); if (checkOut <= e.target.value) setCheckOut(addDays(e.target.value, 1)); }} />}</Field>
            <Field label="Check out">{(id) => <Input id={id} type="date" min={addDays(checkIn, 1)} value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />}</Field>
            <Field label="Adults">{(id) => <Input id={id} type="number" min={1} max={8} value={adults} onChange={(e) => setAdults(Number(e.target.value))} />}</Field>
            <Field label="Children">{(id) => <Input id={id} type="number" min={0} max={6} value={children} onChange={(e) => setChildren(Number(e.target.value))} />}</Field>
            <Field label="Special requests" className="col-span-2">{(id) => <Textarea id={id} value={requests} onChange={(e) => setRequests(e.target.value)} maxLength={500} />}</Field>
            <Field label="Reason for change (optional)" className="col-span-2">{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />}</Field>
          </div>
          {stayChanged && (
            <div className="mb-5 rounded-xl bg-muted/60 p-4">
              {error ? <p className="text-sm text-destructive">{error.message}</p> : quote ? (
                <>
                  <PriceBreakdown quote={quote} compact />
                  <p className="mt-3 text-xs text-muted-foreground">Previously {inr(reservation.grandTotal, true)} · difference {inr(quote.grandTotal - reservation.grandTotal, true)}</p>
                  {quote.available < 1 && <p className="mt-2 text-sm text-destructive">Not available for the new dates.</p>}
                </>
              ) : <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Checking…</p>}
            </div>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy || (stayChanged && (!quote || quote.available < 1))}>{busy && <Spinner />} Save changes</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ───────────── Cancel ───────────── */

export type CancellationTerms = { free: boolean; fee: number; policy: string; paid: number; refundable: number; hoursUntilArrival: number };

export function CancelDialog({ reservationId, terms, onDone, trigger }: { reservationId: string; terms: CancellationTerms | null; onDone: Done; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api<{ refunds: unknown[] }>(`/reservations/${reservationId}/cancel`, { body: { reason, acceptFee: accept } });
      toast.success(res.refunds.length ? "Cancelled. Your refund has been initiated." : "Reservation cancelled");
      setOpen(false);
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Cancel reservation</DialogTitle>
            <DialogDescription>{terms?.policy}</DialogDescription>
          </DialogHeader>
          {terms && (
            <div className="my-4 grid gap-1.5 rounded-xl bg-muted/60 p-4 text-sm">
              <div className="flex justify-between"><span>Paid so far</span><span>{inr(terms.paid, true)}</span></div>
              <div className="flex justify-between"><span>Cancellation charge</span><span className={cn(terms.fee > 0 && "text-destructive")}>{inr(terms.fee, true)}</span></div>
              <div className="flex justify-between font-medium"><span>Refund</span><span className="text-patina">{inr(terms.refundable, true)}</span></div>
            </div>
          )}
          <Field label="Reason">{(id) => <Textarea id={id} required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Tell us why you're cancelling" />}</Field>
          {terms && terms.fee > 0 && (
            <label className="mt-4 flex items-start gap-2 text-sm">
              <Checkbox checked={accept} onCheckedChange={(v) => setAccept(v === true)} className="mt-0.5" />
              I understand a charge of {inr(terms.fee, true)} applies.
            </label>
          )}
          <DialogFooter className="mt-5">
            <Button type="submit" variant="destructive" disabled={busy || (!!terms && terms.fee > 0 && !accept)}>{busy && <Spinner />} Cancel reservation</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ───────────── Service request (in-house) ───────────── */

export function ServiceRequestForm({ reservationId, onDone }: { reservationId: string; onDone: Done }) {
  const [type, setType] = useState("EXTRA_TOWELS");
  const [description, setDescription] = useState("");
  const [time, setTime] = useState("");
  const [priority, setPriority] = useState("NORMAL");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/services/mine", { body: { reservationId, requestType: type, description, priority, preferredTime: time ? new Date(time).toISOString() : null } });
      toast.success("Request sent — the team has been notified");
      setDescription("");
      setTime("");
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <Field label="What do you need?">
        {() => (
          <Select value={type} onValueChange={setType}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{SERVICE_TYPES.map((t) => <SelectItem key={t.v} value={t.v}>{t.l}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </Field>
      <Field label="Preferred time (optional)">{(id) => <Input id={id} type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
      <Field label="Details" className="sm:col-span-2">{(id) => <Textarea id={id} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} placeholder="Anything we should know" />}</Field>
      <div className="flex items-center gap-3 sm:col-span-2">
        <Select value={priority} onValueChange={setPriority}>
          <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>{["LOW", "NORMAL", "HIGH"].map((p) => <SelectItem key={p} value={p}>{p === "NORMAL" ? "Normal" : p === "LOW" ? "Low" : "Urgent-ish"}</SelectItem>)}</SelectContent>
        </Select>
        <Button type="submit" disabled={busy}>{busy && <Spinner />} Send request</Button>
      </div>
    </form>
  );
}

/* ───────────── In-room dining ───────────── */

export function DiningOrder({ reservationId, onDone }: { reservationId: string; onDone: Done }) {
  const { data } = useSWR<{ items: MenuItem[]; categories: string[] }>("/restaurant/menu", fetcher);
  const [cart, setCart] = useState<Record<number, number>>({});
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const items = data?.items ?? [];
  const lines = Object.entries(cart).filter(([, q]) => q > 0).map(([id, q]) => ({ item: items.find((m) => m.id === Number(id))!, q })).filter((l) => l.item);
  const subtotal = lines.reduce((a, l) => a + l.item.price * l.q, 0);
  const set = (id: number, delta: number) => setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(20, (c[id] ?? 0) + delta)) }));

  const order = async () => {
    setBusy(true);
    try {
      await api("/restaurant/orders/mine", { body: { reservationId, notes, items: lines.map((l) => ({ menuItemId: l.item.id, quantity: l.q, unitPrice: l.item.price })) } });
      toast.success("Order placed — it will be added to your room bill");
      setCart({});
      setNotes("");
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_16rem]">
      <div className="grid max-h-[26rem] gap-1 overflow-y-auto pr-1">
        {items.map((m) => (
          <div key={m.id} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-muted/50">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{m.name}</p>
              <p className="truncate text-xs text-muted-foreground">{m.description}</p>
            </div>
            <span className="text-sm tabular-nums">{inr(m.price)}</span>
            <div className="flex items-center gap-1">
              <Button type="button" size="icon-xs" variant="outline" onClick={() => set(m.id, -1)} disabled={!cart[m.id]} aria-label={`Remove ${m.name}`}><Minus /></Button>
              <span className="w-5 text-center text-sm tabular-nums">{cart[m.id] ?? 0}</span>
              <Button type="button" size="icon-xs" variant="outline" onClick={() => set(m.id, 1)} aria-label={`Add ${m.name}`}><Plus /></Button>
            </div>
          </div>
        ))}
      </div>
      <div className="rounded-xl bg-muted/50 p-4 text-sm">
        <p className="font-medium">Your order</p>
        {!lines.length ? <p className="mt-2 text-muted-foreground">Add dishes from the menu.</p> : (
          <ul className="mt-2 grid gap-1">{lines.map((l) => <li key={l.item.id} className="flex justify-between gap-2"><span className="truncate">{l.q} × {l.item.name}</span><span className="tabular-nums">{inr(l.item.price * l.q)}</span></li>)}</ul>
        )}
        <div className="my-3 h-px bg-border" />
        <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">{inr(subtotal)}</span></div>
        <p className="mt-0.5 text-xs text-muted-foreground">+5% GST, charged to your room</p>
        <Input className="mt-3 bg-card" placeholder="Notes (spice level, allergies)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <Button className="mt-3 w-full" disabled={!lines.length || busy} onClick={order}>{busy && <Spinner />} Order to room</Button>
      </div>
    </div>
  );
}

/* ───────────── Review ───────────── */

export function ReviewForm({ reservationId, onDone }: { reservationId: string; onDone: Done }) {
  const [r, setR] = useState({ rating: 5, roomRating: 5, serviceRating: 5, diningRating: 0 });
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/reviews", { body: { reservationId, ...r, diningRating: r.diningRating || null, title, body } });
      toast.success("Thank you! Your review will appear once moderated.");
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="grid gap-4">
      <div className="grid gap-2 sm:grid-cols-2 sm:gap-x-8">
        <StarPicker label="Overall" value={r.rating} onChange={(n) => setR((p) => ({ ...p, rating: n }))} />
        <StarPicker label="Room" value={r.roomRating} onChange={(n) => setR((p) => ({ ...p, roomRating: n }))} />
        <StarPicker label="Service" value={r.serviceRating} onChange={(n) => setR((p) => ({ ...p, serviceRating: n }))} />
        <StarPicker label="Dining (optional)" value={r.diningRating} onChange={(n) => setR((p) => ({ ...p, diningRating: n }))} />
      </div>
      <Field label="Title">{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} maxLength={100} />}</Field>
      <Field label="Your review" hint="At least 20 characters">{(id) => <Textarea id={id} value={body} onChange={(e) => setBody(e.target.value)} required minLength={20} maxLength={2000} rows={4} />}</Field>
      <Button type="submit" disabled={busy} className="justify-self-start">{busy && <Spinner />} Submit review</Button>
    </form>
  );
}

function StarPicker({ label: lab, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span>{lab}</span>
      <span className="flex gap-0.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button type="button" key={n} onClick={() => onChange(n)} aria-label={`${lab} ${n} stars`}>
            <Star className={cn("size-5 transition-colors", n <= value ? "fill-brass text-brass" : "text-border")} />
          </button>
        ))}
      </span>
    </div>
  );
}
