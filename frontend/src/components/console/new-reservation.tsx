"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/shared/field";
import { PaymentForm, type PaymentInput } from "@/components/shared/payment-form";
import { PriceBreakdown } from "@/components/shared/price-breakdown";
import { Spinner } from "@/components/shared/states";
import { cleanPayment } from "@/components/site/reservation-actions";
import { useQuote } from "@/hooks/use-quote";
import { api, fetcher } from "@/lib/api";
import { addDays, hotelToday } from "@/lib/format";
import type { Reservation, RoomType, User } from "@/lib/types";

export function NewReservationDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const today = hotelToday();
  const [q, setQ] = useState("");
  const [guest, setGuest] = useState<User | null>(null);
  const { data: guests } = useSWR<{ items: User[] }>(open && q.length >= 2 ? `/guests?q=${encodeURIComponent(q)}&pageSize=8` : null, fetcher);
  const { data: types } = useSWR<{ items: RoomType[] }>(open ? "/rooms/types" : null, fetcher);
  const [roomTypeId, setRoomTypeId] = useState("");
  const [checkIn, setCheckIn] = useState(addDays(today, 1));
  const [checkOut, setCheckOut] = useState(addDays(today, 3));
  const [adults, setAdults] = useState(2);
  const [children, setChildren] = useState(0);
  const [ratePlan, setRatePlan] = useState<"FLEXIBLE" | "NON_REFUNDABLE">("FLEXIBLE");
  const [offer, setOffer] = useState("");
  const [requests, setRequests] = useState("");
  const [takeDeposit, setTakeDeposit] = useState(false);
  const [payment, setPayment] = useState<PaymentInput>({ method: "CASH" });
  const [busy, setBusy] = useState(false);
  const { quote, error } = useQuote(open && roomTypeId ? { roomTypeId: Number(roomTypeId), checkIn, checkOut, adults, children, ratePlan, offerCode: offer || null } : null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guest) return;
    setBusy(true);
    try {
      const res = await api<{ reservation: Reservation; payment: { ok: boolean; message?: string } | null }>("/reservations", {
        body: { guestId: guest.id, roomTypeId: Number(roomTypeId), checkIn, checkOut, adults, children, ratePlan, offerCode: offer || null, specialRequests: requests,
          depositPreference: takeDeposit ? "PAY_NOW" : "PAY_AT_HOTEL", payment: takeDeposit ? cleanPayment(payment) : undefined },
      });
      if (res.payment && !res.payment.ok) toast.warning(`Booked, but payment failed: ${res.payment.message}`);
      else toast.success(`Reservation ${res.reservation.code} created`);
      onClose();
      router.push(`/console/reservations/${res.reservation.id}`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>New reservation</DialogTitle>
            <DialogDescription>Book on behalf of a registered guest. Create new guests from the Guests page or use Walk-in at the front desk.</DialogDescription>
          </DialogHeader>
          <div className="my-5 grid gap-5 md:grid-cols-[1fr_17rem]">
            <div className="grid content-start gap-4 sm:grid-cols-2">
              <Field label="Guest" className="sm:col-span-2">
                {(id) => guest ? (
                  <div className="flex items-center justify-between rounded-xl border px-3 py-2 text-sm"><span><span className="font-medium">{guest.fullName}</span> · {guest.email}</span><Button type="button" size="xs" variant="ghost" onClick={() => setGuest(null)}>Change</Button></div>
                ) : (
                  <div className="grid gap-2">
                    <Input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, email or mobile" />
                    <div className="flex flex-wrap gap-1.5">{guests?.items.map((u) => <Button key={u.id} type="button" size="sm" variant="outline" onClick={() => setGuest(u)}>{u.fullName}</Button>)}</div>
                  </div>
                )}
              </Field>
              <Field label="Room type" className="sm:col-span-2">{() => (
                <Select value={roomTypeId} onValueChange={setRoomTypeId}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Choose" /></SelectTrigger>
                  <SelectContent>{types?.items.map((t) => <SelectItem key={t.id} value={String(t.id)}>{t.name} (sleeps {t.capacity})</SelectItem>)}</SelectContent>
                </Select>
              )}</Field>
              <Field label="Check in">{(id) => <Input id={id} type="date" min={today} value={checkIn} onChange={(e) => { setCheckIn(e.target.value); if (checkOut <= e.target.value) setCheckOut(addDays(e.target.value, 1)); }} />}</Field>
              <Field label="Check out">{(id) => <Input id={id} type="date" min={addDays(checkIn, 1)} value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />}</Field>
              <Field label="Adults">{(id) => <Input id={id} type="number" min={1} max={8} value={adults} onChange={(e) => setAdults(Number(e.target.value))} />}</Field>
              <Field label="Children">{(id) => <Input id={id} type="number" min={0} max={6} value={children} onChange={(e) => setChildren(Number(e.target.value))} />}</Field>
              <Field label="Rate plan">{() => (
                <Select value={ratePlan} onValueChange={(v) => setRatePlan(v as typeof ratePlan)}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="FLEXIBLE">Flexible</SelectItem><SelectItem value="NON_REFUNDABLE">Prepaid (non-refundable)</SelectItem></SelectContent></Select>
              )}</Field>
              <Field label="Offer code">{(id) => <Input id={id} value={offer} onChange={(e) => setOffer(e.target.value.toUpperCase())} placeholder="Optional" />}</Field>
              <Field label="Special requests" className="sm:col-span-2">{(id) => <Textarea id={id} value={requests} onChange={(e) => setRequests(e.target.value)} rows={2} />}</Field>
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={takeDeposit} onChange={(e) => setTakeDeposit(e.target.checked)} className="accent-[var(--brass)]" /> Collect the deposit now</label>
              {takeDeposit && <div className="sm:col-span-2"><PaymentForm value={payment} onChange={setPayment} allowCash /></div>}
            </div>
            <div className="rounded-2xl bg-muted/50 p-4">
              <p className="mb-3 text-sm font-medium">Quote</p>
              {!roomTypeId ? <p className="text-sm text-muted-foreground">Choose a room type.</p> : error ? <p className="text-sm text-destructive">{error.message}</p> : quote ? (
                <>
                  <PriceBreakdown quote={quote} compact />
                  <p className={`mt-3 text-xs ${quote.available ? "text-patina" : "text-destructive"}`}>{quote.available ? `${quote.available} room(s) available` : "Sold out for these dates"}</p>
                </>
              ) : <Spinner />}
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy || !guest || !quote || quote.available < 1}>{busy && <Spinner />} Create reservation</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
