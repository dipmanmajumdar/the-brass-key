"use client";

import Link from "next/link";
import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { BedDouble, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SearchBar, defaultSearch, type SearchValues } from "@/components/site/search-bar";
import { RoomCard } from "@/components/site/room-card";
import { Reveal } from "@/components/site/reveal";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { fetcher } from "@/lib/api";
import { fmtDate, plural } from "@/lib/format";
import type { Availability } from "@/lib/types";
import { cn } from "@/lib/utils";

const AMENITIES = ["Soaking tub", "Butler service", "Garden view", "Private terrace", "Minibar", "Nespresso"];
const PRICE_BANDS = [
  { key: "any", label: "Any price" },
  { key: "0-8000", label: "Under ₹8,000" },
  { key: "8000-20000", label: "₹8,000 – ₹20,000" },
  { key: "20000-", label: "₹20,000+" },
];

function RoomsInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const d = defaultSearch();
  const search: SearchValues = {
    checkIn: sp.get("checkIn") ?? d.checkIn,
    checkOut: sp.get("checkOut") ?? d.checkOut,
    adults: Number(sp.get("adults") ?? d.adults),
    children: Number(sp.get("children") ?? d.children),
  };
  const [amenities, setAmenities] = useState<string[]>([]);
  const [band, setBand] = useState("any");

  const query = useMemo(() => {
    const q = new URLSearchParams({ checkIn: search.checkIn, checkOut: search.checkOut, adults: String(search.adults), children: String(search.children) });
    if (amenities.length) q.set("amenities", amenities.join(","));
    const [min, max] = band === "any" ? [] : band.split("-");
    if (min) q.set("minRate", min);
    if (max) q.set("maxRate", max);
    return q.toString();
  }, [search.checkIn, search.checkOut, search.adults, search.children, amenities, band]);

  const { data, error, isLoading, mutate } = useSWR<{ items: Availability[]; nights: number }>(`/rooms/availability?${query}`, fetcher);
  const bookParams = (id: number) => new URLSearchParams({ roomTypeId: String(id), checkIn: search.checkIn, checkOut: search.checkOut, adults: String(search.adults), children: String(search.children) }).toString();

  return (
    <div className="mx-auto max-w-6xl px-5 pt-28 sm:pt-32">
      <Reveal>
        <p className="eyebrow mb-3">Rooms & suites</p>
        <h1 className="display text-4xl text-ink sm:text-6xl">Find your room</h1>
        <p className="mt-3 text-muted-foreground">
          {fmtDate(search.checkIn, "EEE d MMM")} → {fmtDate(search.checkOut, "EEE d MMM yyyy")} · {plural(search.adults, "adult")}
          {search.children ? `, ${plural(search.children, "child", "children")}` : ""}
        </p>
      </Reveal>
      <SearchBar
        key={query}
        variant="inline"
        initial={search}
        className="mt-8"
        onSearch={(v) => router.push(`/rooms?${new URLSearchParams({ checkIn: v.checkIn, checkOut: v.checkOut, adults: String(v.adults), children: String(v.children) })}`)}
      />
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <SlidersHorizontal className="mr-1 size-4 text-muted-foreground" />
        {AMENITIES.map((a) => {
          const on = amenities.includes(a);
          return (
            <button key={a} onClick={() => setAmenities((p) => (on ? p.filter((x) => x !== a) : [...p, a]))}
              className={cn("rounded-full border px-3.5 py-1.5 text-xs transition-colors", on ? "border-ink bg-ink text-white" : "bg-card hover:border-brass/50")}>
              {a}
            </button>
          );
        })}
        <span className="mx-1 h-5 w-px bg-border" />
        {PRICE_BANDS.map((b) => (
          <button key={b.key} onClick={() => setBand(b.key)}
            className={cn("rounded-full border px-3.5 py-1.5 text-xs transition-colors", band === b.key ? "border-brass bg-brass-soft text-ink" : "bg-card hover:border-brass/50")}>
            {b.label}
          </button>
        ))}
      </div>

      <div className="mt-8">
        {error ? (
          <ErrorState error={error} retry={() => mutate()} />
        ) : isLoading || !data ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="aspect-[4/5] rounded-3xl" />)}</div>
        ) : !data.items.length ? (
          <EmptyState icon={BedDouble} title="No rooms match these filters">Try removing an amenity or widening the price range.</EmptyState>
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {data.items.map((t, i) => (
              <Reveal key={t.id} delay={(i % 3) * 0.06}>
                <RoomCard
                  room={t}
                  href={`/rooms/${t.id}?${bookParams(t.id)}`}
                  price={t.averageRate}
                  priceNote={t.seasonal ? `${t.seasonal} · avg` : `Avg. over ${plural(t.nights, "night")}`}
                  className={cn(!t.bookable && "opacity-70")}
                  footer={
                    t.bookable ? (
                      <div className="flex flex-col items-end gap-1">
                        {t.available <= 3 && <span className="text-[0.7rem] font-medium text-rose-600">Only {t.available} left</span>}
                        <Button asChild size="pill"><Link href={`/book?${bookParams(t.id)}`}>Reserve</Link></Button>
                      </div>
                    ) : (
                      <span className="text-right text-xs font-medium text-muted-foreground">{!t.fitsParty ? `Sleeps ${t.capacity} max` : "Sold out for these dates"}</span>
                    )
                  }
                />
              </Reveal>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function RoomsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen" />}>
      <RoomsInner />
    </Suspense>
  );
}
