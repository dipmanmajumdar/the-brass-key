"use client";

import Image from "next/image";
import Link from "next/link";
import useSWR from "swr";
import { ArrowRight, Coffee, KeyRound, Sparkles, Star, UtensilsCrossed } from "lucide-react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SearchBar } from "@/components/site/search-bar";
import { RoomCard } from "@/components/site/room-card";
import { Reveal } from "@/components/site/reveal";
import { fetcher } from "@/lib/api";
import { inr } from "@/lib/format";
import type { Offer, RoomType } from "@/lib/types";

const HERO = "https://images.unsplash.com/photo-1590381105924-c72589b9ef3f?auto=format&fit=crop&w=2400&q=80";
const DINING = "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=1800&q=80";
const SPA = "https://images.unsplash.com/photo-1544161515-4ab6ce6db874?auto=format&fit=crop&w=1400&q=80";

type Review = { id: number; rating: number; title: string; body: string; guestName: string; city: string; typeName: string };

export default function HomePage() {
  const { data: types } = useSWR<{ items: RoomType[] }>("/rooms/types", fetcher);
  const { data: offers } = useSWR<{ items: Offer[] }>("/offers", fetcher);
  const { data: reviews } = useSWR<{ items: Review[]; average: number; count: number }>("/reviews", fetcher);

  return (
    <>
      {/* Hero */}
      <section className="relative isolate flex min-h-[100svh] flex-col justify-end overflow-hidden pb-10 sm:pb-14">
        <motion.div className="absolute inset-0 -z-10" initial={{ scale: 1.08 }} animate={{ scale: 1 }} transition={{ duration: 2.4, ease: [0.22, 1, 0.36, 1] }}>
          <Image src={HERO} alt="The Brass Key's teak-panelled heritage lounge" fill priority sizes="100vw" className="object-cover" />
        </motion.div>
        <div className="absolute inset-0 -z-10 bg-gradient-to-b from-black/35 via-black/20 to-black/75" />
        <div className="mx-auto w-full max-w-6xl px-5">
          <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.9, delay: 0.2, ease: [0.22, 1, 0.36, 1] }} className="max-w-3xl text-white">
            <p className="eyebrow mb-4 !text-brass-soft">Park Street · Kolkata</p>
            <h1 className="display text-[2.9rem] sm:text-7xl lg:text-[5.5rem]">
              A key to old Calcutta,
              <br />
              <em className="text-brass-soft">polished</em> for today.
            </h1>
            <p className="mt-5 max-w-xl text-base text-white/80 sm:text-lg">Heritage rooms in Burma teak and hand-burnished brass, a Bengali-modern kitchen, and service that remembers how you take your tea.</p>
          </motion.div>
          <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.9, delay: 0.45, ease: [0.22, 1, 0.36, 1] }} className="mt-10">
            <SearchBar />
          </motion.div>
        </div>
      </section>

      {/* Pillars */}
      <section className="mx-auto max-w-6xl px-5 py-20 sm:py-28">
        <Reveal className="grid gap-12 md:grid-cols-[1fr_1.3fr] md:items-end">
          <div>
            <p className="eyebrow mb-3">The house</p>
            <h2 className="display text-4xl text-ink sm:text-5xl">Small enough to know your name. Grand enough to feel like an occasion.</h2>
          </div>
          <p className="text-[1.05rem] leading-relaxed text-muted-foreground">
            The Brass Key is a boutique hotel of {types ? types.items.length : "five"} room categories set around a quiet courtyard. Every stay is managed end-to-end here — book, change or cancel online, order in-room dining, raise requests, and settle your bill without queueing at the desk.
          </p>
        </Reveal>
        <div className="mt-14 grid gap-5 sm:grid-cols-3">
          {[
            { icon: KeyRound, title: "Keys, not key cards", text: "Every room opens with a solid brass key, restored from the original 1920s locks." },
            { icon: UtensilsCrossed, title: "Brass & Bloom", text: "Calcutta classics — kosha mangsho, daab chingri — served all day, or to your room." },
            { icon: Sparkles, title: "Quietly attentive", text: "Requests from your phone reach the right team in seconds and are tracked to completion." },
          ].map((p, i) => (
            <Reveal key={p.title} delay={i * 0.08} className="surface p-7">
              <span className="mb-5 flex size-11 items-center justify-center rounded-full bg-brass-soft text-brass-deep">
                <p.icon className="size-5" />
              </span>
              <h3 className="font-display text-2xl text-ink">{p.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{p.text}</p>
            </Reveal>
          ))}
        </div>
      </section>

      {/* Rooms */}
      <section className="bg-gradient-to-b from-transparent via-brass-soft/25 to-transparent py-20">
        <div className="mx-auto max-w-6xl px-5">
          <Reveal className="mb-10 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <p className="eyebrow mb-3">Rooms & suites</p>
              <h2 className="display text-4xl text-ink sm:text-5xl">Choose your corner of the house</h2>
            </div>
            <Button asChild variant="outline" size="pill">
              <Link href="/rooms">Check availability <ArrowRight /></Link>
            </Button>
          </Reveal>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {!types
              ? Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="aspect-[4/5] rounded-3xl" />)
              : types.items.slice(0, 6).map((t, i) => (
                  <Reveal key={t.id} delay={(i % 3) * 0.08}>
                    <RoomCard room={t} href={`/rooms/${t.id}`} />
                  </Reveal>
                ))}
          </div>
        </div>
      </section>

      {/* Dining */}
      <section className="mx-auto max-w-6xl px-5 py-20">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.25fr_1fr]">
          <Reveal className="relative min-h-[26rem] overflow-hidden rounded-[2rem]">
            <Image src={DINING} alt="Brass & Bloom dining room" fill sizes="(min-width: 1024px) 60vw, 100vw" className="object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
            <div className="absolute bottom-0 p-8 text-white">
              <p className="eyebrow !text-brass-soft">Brass & Bloom</p>
              <h3 className="display mt-2 text-4xl">Dinner, the Calcutta way</h3>
              <Button asChild variant="glass" size="pill" className="mt-5">
                <Link href="/dining">See the menu <ArrowRight /></Link>
              </Button>
            </div>
          </Reveal>
          <div className="grid gap-6">
            <Reveal delay={0.1} className="relative min-h-[12rem] overflow-hidden rounded-[2rem]">
              <Image src={SPA} alt="Spa treatment" fill sizes="(min-width: 1024px) 40vw, 100vw" className="object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
              <p className="absolute bottom-6 left-7 font-display text-3xl text-white">Ayurvedic spa rituals</p>
            </Reveal>
            <Reveal delay={0.15} className="surface flex flex-col justify-between gap-4 p-7">
              <Coffee className="size-6 text-brass-deep" />
              <p className="font-display text-2xl leading-snug text-ink">“Darjeeling first flush, poured at four, every afternoon in the courtyard.”</p>
              <p className="text-sm text-muted-foreground">Complimentary for in-house guests</p>
            </Reveal>
          </div>
        </div>
      </section>

      {/* Offers */}
      {offers && offers.items.length > 0 && (
        <section className="mx-auto max-w-6xl px-5 py-12">
          <Reveal className="mb-8 flex items-end justify-between gap-4">
            <div>
              <p className="eyebrow mb-3">Offers & packages</p>
              <h2 className="display text-4xl text-ink">Reasons to stay a little longer</h2>
            </div>
            <Link href="/offers" className="hidden text-sm text-brass-deep hover:underline sm:block">All offers →</Link>
          </Reveal>
          <div className="-mx-5 flex snap-x gap-5 overflow-x-auto px-5 pb-4 [scrollbar-width:none]">
            {offers.items.map((o) => (
              <Link key={o.id} href={`/offers#${o.code}`} className="group surface relative min-w-[17rem] flex-1 snap-start overflow-hidden p-6 transition-transform hover:-translate-y-1 sm:min-w-[19rem]">
                <p className="eyebrow">{o.offerType.replace(/_/g, " ")}</p>
                <p className="mt-3 font-display text-[1.7rem] leading-tight text-ink">{o.name}</p>
                <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{o.description}</p>
                <div className="mt-5 flex items-center justify-between">
                  <span className="rounded-full bg-ink px-3 py-1 font-mono text-xs tracking-wider text-white">{o.code}</span>
                  <span className="font-display text-2xl text-brass-deep">{o.discountType === "PERCENT" ? `${o.discountValue}% off` : `${inr(o.discountValue)} off`}</span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Reviews */}
      {reviews && reviews.items.length > 0 && (
        <section className="mx-auto max-w-6xl px-5 py-20">
          <Reveal className="mb-10 text-center">
            <p className="eyebrow mb-3">Guest stories</p>
            <h2 className="display text-4xl text-ink sm:text-5xl">Rated {reviews.average.toFixed(1)} by {reviews.count} guests</h2>
            <div className="mt-3 flex justify-center gap-1">
              {Array.from({ length: 5 }).map((_, i) => <Star key={i} className={`size-4 ${i < Math.round(reviews.average) ? "fill-brass text-brass" : "text-border"}`} />)}
            </div>
          </Reveal>
          <div className="grid gap-5 md:grid-cols-3">
            {reviews.items.slice(0, 3).map((r, i) => (
              <Reveal key={r.id} delay={i * 0.08} className="surface flex flex-col gap-4 p-7">
                <div className="flex gap-0.5">{Array.from({ length: r.rating }).map((_, k) => <Star key={k} className="size-3.5 fill-brass text-brass" />)}</div>
                <p className="font-display text-xl leading-snug text-ink">“{r.title}”</p>
                <p className="line-clamp-4 text-sm leading-relaxed text-muted-foreground">{r.body}</p>
                <p className="mt-auto text-xs text-foreground/60">{r.guestName} · {r.city} · {r.typeName}</p>
              </Reveal>
            ))}
          </div>
        </section>
      )}

      {/* CTA */}
      <section className="mx-auto max-w-6xl px-5">
        <Reveal className="relative overflow-hidden rounded-[2rem] bg-ink px-8 py-16 text-center text-white sm:px-16">
          <div className="pointer-events-none absolute -top-24 left-1/2 size-[30rem] -translate-x-1/2 rounded-full bg-brass/25 blur-3xl" />
          <p className="eyebrow relative !text-brass-soft">Your key is waiting</p>
          <h2 className="display relative mt-3 text-4xl sm:text-6xl">Plan your stay at The Brass Key</h2>
          <p className="relative mx-auto mt-4 max-w-lg text-white/70">Flexible rates with free cancellation up to 48 hours before arrival, or save more with our prepaid rate.</p>
          <div className="relative mt-8 flex flex-wrap justify-center gap-3">
            <Button asChild variant="brass" size="xl"><Link href="/rooms">Check availability</Link></Button>
            <Button asChild variant="glass" size="xl"><Link href="/register">Create an account</Link></Button>
          </div>
        </Reveal>
      </section>
    </>
  );
}
