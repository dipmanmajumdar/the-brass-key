"use client";

import Image from "next/image";
import Link from "next/link";
import useSWR from "swr";
import { toast } from "sonner";
import { Copy, Gift } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Reveal } from "@/components/site/reveal";
import { EmptyState } from "@/components/shared/states";
import { fetcher } from "@/lib/api";
import { fmtDate, inr, label } from "@/lib/format";
import type { Offer, RoomType } from "@/lib/types";

export default function OffersPage() {
  const { data } = useSWR<{ items: Offer[] }>("/offers", fetcher);
  const { data: types } = useSWR<{ items: RoomType[] }>("/rooms/types", fetcher);
  const typeName = (id: number) => types?.items.find((t) => t.id === id)?.name;

  return (
    <div className="mx-auto max-w-6xl px-5 pt-28 sm:pt-32">
      <Reveal>
        <p className="eyebrow mb-3">Offers & packages</p>
        <h1 className="display text-5xl text-ink sm:text-6xl">Stay well, for less</h1>
        <p className="mt-3 max-w-xl text-muted-foreground">Apply a code when you reserve. Offers are validated live against your dates, length of stay and room.</p>
      </Reveal>
      <div className="mt-10 grid gap-6 md:grid-cols-2">
        {!data ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-80 rounded-3xl" />)
        ) : !data.items.length ? (
          <EmptyState icon={Gift} title="No offers right now" className="md:col-span-2">Check back soon.</EmptyState>
        ) : (
          data.items.map((o, i) => (
            <Reveal key={o.id} delay={(i % 2) * 0.08}>
              <article id={o.code} className="surface flex h-full flex-col overflow-hidden scroll-mt-28">
                {o.image && (
                  <div className="relative h-48">
                    <Image src={o.image} alt={o.name} fill sizes="(min-width: 768px) 50vw, 100vw" className="object-cover" />
                    <span className="glass-dark absolute top-4 left-4 rounded-full px-3 py-1 text-xs text-white">{label(o.offerType)}</span>
                  </div>
                )}
                <div className="flex flex-1 flex-col gap-3 p-6">
                  <div className="flex items-start justify-between gap-4">
                    <h2 className="font-display text-3xl text-ink">{o.name}</h2>
                    <p className="shrink-0 font-display text-3xl text-brass-deep">{o.discountType === "PERCENT" ? `${o.discountValue}%` : inr(o.discountValue)}<span className="ml-1 font-sans text-xs text-muted-foreground">off</span></p>
                  </div>
                  <p className="text-sm text-muted-foreground">{o.description}</p>
                  {o.inclusions && <p className="text-sm"><span className="font-medium">Includes:</span> {o.inclusions}</p>}
                  <ul className="mt-1 grid gap-1 text-xs text-muted-foreground">
                    <li>Valid for arrivals {fmtDate(o.validFrom)} – {fmtDate(o.validTo)}</li>
                    {o.minNights > 1 && <li>Minimum stay {o.minNights} nights</li>}
                    {o.eligibleRoomTypeIds.length > 0 && <li>Rooms: {o.eligibleRoomTypeIds.map(typeName).filter(Boolean).join(", ")}</li>}
                    {o.usageLimit != null && <li>{o.usageLimit - o.usedCount} redemptions remaining</li>}
                  </ul>
                  <div className="mt-auto flex items-center justify-between gap-3 pt-4">
                    <button onClick={() => { void navigator.clipboard.writeText(o.code); toast.success(`Copied ${o.code}`); }} className="flex items-center gap-2 rounded-full border border-dashed border-brass px-4 py-2 font-mono text-sm tracking-wider hover:bg-brass-soft/50">
                      {o.code} <Copy className="size-3.5" />
                    </button>
                    <Button asChild size="pill"><Link href="/rooms">Find a room</Link></Button>
                  </div>
                </div>
              </article>
            </Reveal>
          ))
        )}
      </div>
    </div>
  );
}
