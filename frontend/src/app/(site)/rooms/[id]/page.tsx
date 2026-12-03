"use client";

import Image from "next/image";
import Link from "next/link";
import { Suspense, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { BedDouble, Check, Eye, Maximize2, Star, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { PriceBreakdown } from "@/components/shared/price-breakdown";
import { ErrorState, Spinner } from "@/components/shared/states";
import { Reveal } from "@/components/site/reveal";
import { defaultSearch } from "@/components/site/search-bar";
import { useQuote } from "@/hooks/use-quote";
import { fetcher } from "@/lib/api";
import { addDays, fmtDate, hotelToday, inr } from "@/lib/format";
import type { RoomType } from "@/lib/types";

type Detail = RoomType & {
  seasons: { id: number; name: string; startDate: string; endDate: string; rate: number }[];
  roomCount: number;
  reviews: { id: number; rating: number; title: string; body: string; guest: string; createdAt: string }[];
};

function RoomDetailInner() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const d = defaultSearch();
  const { data, error } = useSWR<Detail>(`/rooms/types/${id}`, fetcher);
  const [checkIn, setCheckIn] = useState(sp.get("checkIn") ?? d.checkIn);
  const [checkOut, setCheckOut] = useState(sp.get("checkOut") ?? d.checkOut);
  const [adults, setAdults] = useState(Number(sp.get("adults") ?? 2));
  const [children, setChildren] = useState(Number(sp.get("children") ?? 0));
  const [ratePlan, setRatePlan] = useState<"FLEXIBLE" | "NON_REFUNDABLE">("FLEXIBLE");
  const [offerInput, setOfferInput] = useState("");
  const [offerCode, setOfferCode] = useState<string | null>(null);
  const { quote, error: quoteError, loading } = useQuote(data ? { roomTypeId: data.id, checkIn, checkOut, adults, children, ratePlan, offerCode } : null);

  if (error) return <div className="mx-auto max-w-6xl px-5 pt-32"><ErrorState error={error} /></div>;
  if (!data) return <div className="mx-auto max-w-6xl px-5 pt-32"><Skeleton className="h-[60vh] rounded-3xl" /></div>;

  const bookHref = `/book?${new URLSearchParams({ roomTypeId: String(data.id), checkIn, checkOut, adults: String(adults), children: String(children), ratePlan, ...(offerCode ? { offer: offerCode } : {}) })}`;

  return (
    <div className="mx-auto max-w-6xl px-5 pt-24 sm:pt-28">
      <Reveal className="grid h-[22rem] gap-3 overflow-hidden rounded-[2rem] sm:h-[30rem] sm:grid-cols-[2fr_1fr] sm:grid-rows-2">
        <div className="relative sm:row-span-2"><Image src={data.images[0]} alt={data.name} fill priority sizes="(min-width: 640px) 66vw, 100vw" className="object-cover" /></div>
        {data.images.slice(1, 3).map((src, i) => (
          <div key={src} className="relative hidden sm:block"><Image src={src} alt={`${data.name} view ${i + 2}`} fill sizes="33vw" className="object-cover" /></div>
        ))}
      </Reveal>

      <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_24rem]">
        <div>
          <p className="eyebrow mb-2">{data.tagline}</p>
          <h1 className="display text-5xl text-ink sm:text-6xl">{data.name}</h1>
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-foreground/70">
            <span className="flex items-center gap-1.5"><Users className="size-4 text-brass-deep" /> Sleeps {data.capacity}</span>
            <span className="flex items-center gap-1.5"><BedDouble className="size-4 text-brass-deep" /> {data.bedType}</span>
            <span className="flex items-center gap-1.5"><Maximize2 className="size-4 text-brass-deep" /> {data.sizeSqm} m²</span>
            <span className="flex items-center gap-1.5"><Eye className="size-4 text-brass-deep" /> {data.view} view</span>
            {data.rating && <span className="flex items-center gap-1.5"><Star className="size-4 fill-brass text-brass" /> {data.rating.average.toFixed(1)} ({data.rating.count} reviews)</span>}
          </div>
          <p className="mt-6 max-w-2xl text-[1.05rem] leading-relaxed text-muted-foreground">{data.description}</p>

          <h2 className="mt-10 mb-4 font-display text-3xl text-ink">In the room</h2>
          <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {data.amenities.map((a) => (
              <li key={a} className="flex items-center gap-2.5 text-sm"><Check className="size-4 text-patina" /> {a}</li>
            ))}
          </ul>

          {data.seasons.length > 0 && (
            <div className="mt-10 rounded-2xl border border-brass/30 bg-brass-soft/40 p-5 text-sm">
              <p className="font-medium text-ink">Seasonal pricing</p>
              {data.seasons.map((s) => (
                <p key={s.id} className="mt-1 text-muted-foreground">{s.name}: {fmtDate(s.startDate, "d MMM")} – {fmtDate(s.endDate, "d MMM yyyy")} at {inr(s.rate)} / night</p>
              ))}
            </div>
          )}

          {data.reviews.length > 0 && (
            <>
              <h2 className="mt-12 mb-4 font-display text-3xl text-ink">What guests say</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {data.reviews.map((r) => (
                  <div key={r.id} className="surface p-5">
                    <div className="flex gap-0.5">{Array.from({ length: r.rating }).map((_, k) => <Star key={k} className="size-3.5 fill-brass text-brass" />)}</div>
                    <p className="mt-2 font-medium">{r.title}</p>
                    <p className="mt-1 line-clamp-4 text-sm text-muted-foreground">{r.body}</p>
                    <p className="mt-3 text-xs text-foreground/60">{r.guest} · {fmtDate(r.createdAt, "MMM yyyy")}</p>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="surface p-5">
            <p className="font-display text-3xl text-ink">{quote ? inr(quote.grandTotal) : inr(data.baseRate)}<span className="ml-1 font-sans text-xs text-muted-foreground">{quote ? `total · ${quote.nights} nights` : "/ night"}</span></p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <label className="rounded-xl border px-3 py-2 text-xs">
                <span className="text-muted-foreground">Check in</span>
                <input type="date" className="block w-full bg-transparent text-sm font-medium outline-none" min={hotelToday()} value={checkIn}
                  onChange={(e) => { setCheckIn(e.target.value); if (checkOut <= e.target.value) setCheckOut(addDays(e.target.value, 1)); }} />
              </label>
              <label className="rounded-xl border px-3 py-2 text-xs">
                <span className="text-muted-foreground">Check out</span>
                <input type="date" className="block w-full bg-transparent text-sm font-medium outline-none" min={addDays(checkIn, 1)} value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
              </label>
              <label className="rounded-xl border px-3 py-2 text-xs">
                <span className="text-muted-foreground">Adults</span>
                <select className="block w-full bg-transparent text-sm font-medium outline-none" value={adults} onChange={(e) => setAdults(Number(e.target.value))}>
                  {Array.from({ length: Math.max(1, data.capacity) }).map((_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                </select>
              </label>
              <label className="rounded-xl border px-3 py-2 text-xs">
                <span className="text-muted-foreground">Children</span>
                <select className="block w-full bg-transparent text-sm font-medium outline-none" value={children} onChange={(e) => setChildren(Number(e.target.value))}>
                  {Array.from({ length: Math.max(1, data.capacity) }).map((_, i) => <option key={i} value={i}>{i}</option>)}
                </select>
              </label>
            </div>
            <RadioGroup value={ratePlan} onValueChange={(v) => setRatePlan(v as typeof ratePlan)} className="mt-4 gap-2">
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-[[data-state=checked]]:border-brass has-[[data-state=checked]]:bg-brass-soft/40">
                <RadioGroupItem value="FLEXIBLE" className="mt-0.5" />
                <span className="text-sm"><span className="font-medium">Flexible</span><span className="block text-xs text-muted-foreground">Free cancellation until 48h before arrival · 20% deposit</span></span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-[[data-state=checked]]:border-brass has-[[data-state=checked]]:bg-brass-soft/40">
                <RadioGroupItem value="NON_REFUNDABLE" className="mt-0.5" />
                <span className="text-sm"><span className="font-medium">Prepaid · save 10%</span><span className="block text-xs text-muted-foreground">Pay in full now, no refunds</span></span>
              </label>
            </RadioGroup>
            <div className="mt-3 flex gap-2">
              <Input placeholder="Offer code" value={offerInput} onChange={(e) => setOfferInput(e.target.value.toUpperCase())} className="uppercase" />
              <Button variant="outline" onClick={() => setOfferCode(offerInput.trim() || null)} disabled={!offerInput.trim()}>Apply</Button>
            </div>
            {offerCode && !quoteError && quote?.offer && <p className="mt-1.5 text-xs text-patina">Offer {quote.offer.code} applied</p>}
            <div className="mt-4 min-h-24">
              {loading && !quote ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Calculating…</div>
              ) : quoteError ? (
                <div className="grid gap-2">
                  <p className="rounded-xl bg-destructive/5 px-3 py-2 text-sm text-destructive">{quoteError.message}</p>
                  {offerCode && <button className="text-left text-xs underline" onClick={() => { setOfferCode(null); setOfferInput(""); }}>Remove offer code</button>}
                </div>
              ) : quote ? (
                <PriceBreakdown quote={quote} compact />
              ) : null}
            </div>
            {quote && quote.available < 1 ? (
              <p className="mt-4 rounded-xl bg-muted px-3 py-2.5 text-center text-sm">Sold out for these dates</p>
            ) : (
              <Button asChild size="xl" className="mt-4 w-full" disabled={!quote}>
                <Link href={quote ? bookHref : "#"} aria-disabled={!quote}>Reserve</Link>
              </Button>
            )}
            <p className="mt-2 text-center text-xs text-muted-foreground">You won’t be charged until you confirm.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function RoomDetailPage() {
  return (
    <Suspense fallback={<div className="min-h-screen" />}>
      <RoomDetailInner />
    </Suspense>
  );
}
