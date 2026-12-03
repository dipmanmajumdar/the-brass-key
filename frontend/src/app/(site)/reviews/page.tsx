"use client";

import useSWR from "swr";
import { Star } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Reveal } from "@/components/site/reveal";
import { fetcher } from "@/lib/api";
import { fmtDate } from "@/lib/format";

type Review = { id: number; rating: number; roomRating: number; serviceRating: number; diningRating: number | null; title: string; body: string; guestName: string; city: string; typeName: string; createdAt: string };

export default function ReviewsPage() {
  const { data } = useSWR<{ items: Review[]; average: number; count: number }>("/reviews", fetcher);
  return (
    <div className="mx-auto max-w-6xl px-5 pt-28 sm:pt-32">
      <Reveal className="text-center">
        <p className="eyebrow mb-3">Guest stories</p>
        <h1 className="display text-5xl text-ink sm:text-6xl">In their words</h1>
        {data && (
          <div className="mt-5 flex items-center justify-center gap-3">
            <span className="font-display text-5xl text-brass-deep">{data.average.toFixed(1)}</span>
            <span className="text-left text-sm text-muted-foreground">
              <span className="flex gap-0.5">{Array.from({ length: 5 }).map((_, i) => <Star key={i} className={`size-4 ${i < Math.round(data.average) ? "fill-brass text-brass" : "text-border"}`} />)}</span>
              {data.count} verified stays
            </span>
          </div>
        )}
        <p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">Only guests who completed a stay can leave a review, and each one is moderated before it appears here.</p>
      </Reveal>
      <div className="mt-12 columns-1 gap-5 md:columns-2 lg:columns-3">
        {!data
          ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="mb-5 h-56 rounded-3xl" />)
          : data.items.map((r) => (
              <Reveal key={r.id} className="surface mb-5 break-inside-avoid p-6">
                <div className="flex gap-0.5">{Array.from({ length: 5 }).map((_, k) => <Star key={k} className={`size-3.5 ${k < r.rating ? "fill-brass text-brass" : "text-border"}`} />)}</div>
                <p className="mt-3 font-display text-2xl leading-snug text-ink">{r.title}</p>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{r.body}</p>
                <div className="mt-4 flex flex-wrap gap-x-3 gap-y-1 text-[0.7rem] text-muted-foreground">
                  <span>Room {r.roomRating}/5</span><span>Service {r.serviceRating}/5</span>{r.diningRating && <span>Dining {r.diningRating}/5</span>}
                </div>
                <p className="mt-3 border-t pt-3 text-xs text-foreground/60">{r.guestName} · {r.city} · {r.typeName} · {fmtDate(r.createdAt, "MMM yyyy")}</p>
              </Reveal>
            ))}
      </div>
    </div>
  );
}
