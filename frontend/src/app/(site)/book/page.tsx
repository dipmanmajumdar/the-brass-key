"use client";

import Image from "next/image";
import Link from "next/link";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { ArrowLeft, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { PriceBreakdown } from "@/components/shared/price-breakdown";
import { PaymentForm, emptyPayment, type PaymentInput } from "@/components/shared/payment-form";
import { ErrorState, Spinner } from "@/components/shared/states";
import { useQuote } from "@/hooks/use-quote";
import { api, ApiError, fetcher } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, inr, plural } from "@/lib/format";
import type { Reservation, RoomType } from "@/lib/types";

function BookInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const { user, loading: authLoading, isStaff } = useAuth();
  const roomTypeId = Number(sp.get("roomTypeId"));
  const checkIn = sp.get("checkIn") ?? "";
  const checkOut = sp.get("checkOut") ?? "";
  const adults = Number(sp.get("adults") ?? 2);
  const children = Number(sp.get("children") ?? 0);
  const [ratePlan, setRatePlan] = useState<"FLEXIBLE" | "NON_REFUNDABLE">((sp.get("ratePlan") as "FLEXIBLE") ?? "FLEXIBLE");
  const offerCode = sp.get("offer");
  const [depositChoice, setDeposit] = useState<"PAY_NOW" | "PAY_AT_HOTEL">("PAY_NOW");
  const deposit = ratePlan === "NON_REFUNDABLE" ? "PAY_NOW" : depositChoice;
  const [payment, setPayment] = useState<PaymentInput>(emptyPayment);
  const [requests, setRequests] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { data: type } = useSWR<RoomType>(roomTypeId ? `/rooms/types/${roomTypeId}` : null, fetcher);
  const { quote, error } = useQuote(roomTypeId && checkIn && checkOut ? { roomTypeId, checkIn, checkOut, adults, children, ratePlan, offerCode } : null);

  if (!roomTypeId || !checkIn) {
    return <div className="mx-auto max-w-3xl px-5 pt-32"><ErrorState error={new Error("Choose a room and dates first.")} /><Button asChild className="mt-4"><Link href="/rooms">Browse rooms</Link></Button></div>;
  }

  const here = `/book?${sp.toString()}`;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await api<{ reservation: Reservation; payment: { ok: boolean; message?: string } | null }>("/reservations", {
        body: {
          roomTypeId, checkIn, checkOut, adults, children, ratePlan, offerCode, specialRequests: requests, depositPreference: deposit,
          payment: deposit === "PAY_NOW" ? { ...payment, cardNumber: payment.cardNumber?.replace(/\s/g, ""), idempotencyKey: crypto.randomUUID() } : undefined,
        },
      });
      if (res.payment && !res.payment.ok) toast.warning(`Reservation confirmed, but the payment failed: ${res.payment.message} You can pay the deposit from your booking page.`, { duration: 9000 });
      else toast.success(`Reservation ${res.reservation.code} confirmed`);
      router.push(`/account/reservations/${res.reservation.id}?new=1`);
    } catch (err) {
      toast.error((err as ApiError).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-5 pt-28 sm:pt-32">
      <Link href={`/rooms/${roomTypeId}?${sp.toString()}`} className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-ink"><ArrowLeft className="size-4" /> Back to room</Link>
      <h1 className="display text-4xl text-ink sm:text-5xl">Confirm your stay</h1>

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_24rem]">
        <div className="grid content-start gap-6">
          {authLoading ? null : !user ? (
            <div className="surface p-6">
              <p className="font-display text-2xl text-ink">Sign in to complete your booking</p>
              <p className="mt-1 text-sm text-muted-foreground">Your reservation, invoices and requests live in your guest account.</p>
              <div className="mt-5 flex flex-wrap gap-2">
                <Button asChild size="pill"><Link href={`/login?next=${encodeURIComponent(here)}`}>Sign in</Link></Button>
                <Button asChild size="pill" variant="outline"><Link href={`/register?next=${encodeURIComponent(here)}`}>Create an account</Link></Button>
              </div>
            </div>
          ) : isStaff ? (
            <div className="surface p-6 text-sm">
              Signed in as staff. Create reservations for guests from the <Link href="/console/reservations" className="text-brass-deep underline">staff console</Link>.
            </div>
          ) : (
            <form onSubmit={submit} className="grid gap-6">
              <section className="surface p-6">
                <p className="eyebrow mb-1">Guest</p>
                <p className="font-medium">{user.fullName}</p>
                <p className="text-sm text-muted-foreground">{user.email} · {user.mobile}</p>
                <label className="mt-5 grid gap-1.5 text-sm">
                  <span className="font-medium">Special requests <span className="font-normal text-muted-foreground">(optional)</span></span>
                  <Textarea value={requests} maxLength={500} onChange={(e) => setRequests(e.target.value)} placeholder="Arrival time, pillow preference, celebrations…" />
                </label>
              </section>
              <section className="surface p-6">
                <p className="eyebrow mb-3">Rate</p>
                <RadioGroup value={ratePlan} onValueChange={(v) => setRatePlan(v as typeof ratePlan)} className="gap-2 sm:grid-cols-2">
                  {[
                    { v: "FLEXIBLE", t: "Flexible", d: "Free cancellation until 48 hours before arrival" },
                    { v: "NON_REFUNDABLE", t: "Prepaid — save 10%", d: "Pay the full amount now. Non-refundable." },
                  ].map((o) => (
                    <label key={o.v} className="flex cursor-pointer items-start gap-3 rounded-xl border p-4 has-[[data-state=checked]]:border-brass has-[[data-state=checked]]:bg-brass-soft/40">
                      <RadioGroupItem value={o.v} className="mt-0.5" />
                      <span className="text-sm"><span className="font-medium">{o.t}</span><span className="block text-xs text-muted-foreground">{o.d}</span></span>
                    </label>
                  ))}
                </RadioGroup>
              </section>
              <section className="surface p-6">
                <p className="eyebrow mb-3">Payment</p>
                {ratePlan === "FLEXIBLE" && (
                  <RadioGroup value={deposit} onValueChange={(v) => setDeposit(v as typeof deposit)} className="mb-5 gap-2 sm:grid-cols-2">
                    <label className="flex cursor-pointer items-start gap-3 rounded-xl border p-4 has-[[data-state=checked]]:border-brass has-[[data-state=checked]]:bg-brass-soft/40">
                      <RadioGroupItem value="PAY_NOW" className="mt-0.5" />
                      <span className="text-sm"><span className="font-medium">Pay deposit now</span><span className="block text-xs text-muted-foreground">{quote ? inr(quote.depositRequired) : "—"} guarantees the room</span></span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-3 rounded-xl border p-4 has-[[data-state=checked]]:border-brass has-[[data-state=checked]]:bg-brass-soft/40">
                      <RadioGroupItem value="PAY_AT_HOTEL" className="mt-0.5" />
                      <span className="text-sm"><span className="font-medium">Pay at the hotel</span><span className="block text-xs text-muted-foreground">Deposit collected at check-in</span></span>
                    </label>
                  </RadioGroup>
                )}
                {deposit === "PAY_NOW" ? <PaymentForm value={payment} onChange={setPayment} /> : <p className="text-sm text-muted-foreground">No payment is taken now. Please carry a valid photo ID to check in.</p>}
              </section>
              <Button type="submit" size="xl" disabled={!quote || submitting || quote.available < 1} className="h-12">
                {submitting ? <Spinner /> : <Lock className="size-4" />}
                {deposit === "PAY_NOW" && quote ? `Confirm & pay ${inr(quote.depositRequired)}` : "Confirm reservation"}
              </Button>
              <p className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="size-4 text-patina" /> Only the last four digits of your card are stored.</p>
            </form>
          )}
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="surface overflow-hidden">
            {type && (
              <div className="relative h-40"><Image src={type.images[0]} alt={type.name} fill sizes="24rem" className="object-cover" /></div>
            )}
            <div className="p-5">
              <p className="font-display text-2xl text-ink">{type?.name ?? "…"}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {fmtDate(checkIn, "EEE d MMM")} → {fmtDate(checkOut, "EEE d MMM yyyy")}
                <br />
                {plural(adults, "adult")}{children ? `, ${plural(children, "child", "children")}` : ""}
              </p>
              <div className="my-4 h-px bg-border" />
              {error ? <p className="text-sm text-destructive">{error.message}</p> : quote ? <PriceBreakdown quote={quote} /> : <div className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Calculating…</div>}
              {quote && quote.available < 1 && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">This room type has just sold out for these dates.</p>}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function BookPage() {
  return (
    <Suspense fallback={<div className="min-h-screen" />}>
      <BookInner />
    </Suspense>
  );
}
