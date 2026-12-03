"use client";

import Image from "next/image";
import useSWR from "swr";
import { Leaf } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Reveal } from "@/components/site/reveal";
import { fetcher } from "@/lib/api";
import { inr, label } from "@/lib/format";
import type { MenuItem } from "@/lib/types";

const IMG = "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=2000&q=80";

export default function DiningPage() {
  const { data } = useSWR<{ items: MenuItem[]; categories: string[] }>("/restaurant/menu", fetcher);
  return (
    <>
      <section className="relative flex h-[60svh] min-h-[26rem] items-end overflow-hidden">
        <Image src={IMG} alt="Plated dishes at Brass & Bloom" fill priority sizes="100vw" className="object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-black/30" />
        <div className="relative mx-auto w-full max-w-6xl px-5 pb-12 text-white">
          <p className="eyebrow !text-brass-soft">Brass & Bloom · All-day dining</p>
          <h1 className="display mt-3 text-5xl sm:text-7xl">The Calcutta table</h1>
          <p className="mt-3 max-w-xl text-white/80">Bengali home cooking and a few continental favourites. In-house guests can order any dish to their room from their reservation page — it is added to the room bill.</p>
        </div>
      </section>
      <div className="mx-auto max-w-4xl px-5 py-16">
        {!data ? (
          <div className="grid gap-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-xl" />)}</div>
        ) : (
          data.categories.map((c) => {
            const items = data.items.filter((m) => m.category === c);
            if (!items.length) return null;
            return (
              <Reveal key={c} className="mb-14">
                <h2 className="display mb-6 text-center text-4xl text-ink">{label(c)}</h2>
                <div className="brass-rule mx-auto mb-8 w-40" />
                <ul className="grid gap-6">
                  {items.map((m) => (
                    <li key={m.id} className="flex items-baseline gap-3">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 font-medium text-ink">{m.name}{m.vegetarian && <Leaf className="size-3.5 text-patina" aria-label="Vegetarian" />}</p>
                        <p className="text-sm text-muted-foreground">{m.description}</p>
                      </div>
                      <span className="flex-1 translate-y-[-4px] border-b border-dotted border-foreground/20" />
                      <span className="font-display text-xl text-brass-deep tabular-nums">{inr(m.price)}</span>
                    </li>
                  ))}
                </ul>
              </Reveal>
            );
          })
        )}
        <p className="text-center text-xs text-muted-foreground">Prices exclude 5% GST. <Leaf className="inline size-3 text-patina" /> vegetarian.</p>
      </div>
    </>
  );
}
