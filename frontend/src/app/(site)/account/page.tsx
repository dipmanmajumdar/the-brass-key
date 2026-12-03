"use client";

import Image from "next/image";
import Link from "next/link";
import useSWR from "swr";
import { ArrowRight, BedDouble, CalendarDays, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, LoadingBlock } from "@/components/shared/states";
import { VerifyBanner } from "@/components/site/verify-banner";
import { fetcher } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, inr, plural } from "@/lib/format";
import type { Reservation } from "@/lib/types";

export default function AccountPage() {
  const { user } = useAuth();
  const { data } = useSWR<{ items: Reservation[] }>("/reservations/mine", fetcher);
  const items = data?.items ?? [];
  const current = items.filter((r) => r.status === "CHECKED_IN");
  const upcoming = items.filter((r) => r.status === "CONFIRMED").sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const past = items.filter((r) => ["CHECKED_OUT", "CANCELLED", "NO_SHOW"].includes(r.status));

  return (
    <>
      <VerifyBanner />
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="eyebrow mb-2">Your account</p>
          <h1 className="display text-4xl text-ink sm:text-5xl">Hello, {user?.fullName.split(" ")[0]}</h1>
        </div>
        <Button asChild size="pill"><Link href="/rooms">Book a new stay <ArrowRight /></Link></Button>
      </div>

      {!data ? (
        <LoadingBlock rows={3} />
      ) : !items.length ? (
        <EmptyState icon={BedDouble} title="No reservations yet">
          Your stays will appear here. <Link href="/rooms" className="text-brass-deep underline">Find a room</Link>
        </EmptyState>
      ) : (
        <div className="grid gap-10">
          {current.map((r) => (
            <Link key={r.id} href={`/account/reservations/${r.id}`} className="group relative block overflow-hidden rounded-[2rem] bg-ink text-white">
              {r.image && <Image src={r.image} alt="" fill sizes="100vw" className="object-cover opacity-40 transition-transform duration-1000 group-hover:scale-105" />}
              <div className="relative flex flex-col gap-6 p-7 sm:flex-row sm:items-end sm:justify-between sm:p-10">
                <div>
                  <p className="eyebrow flex items-center gap-2 !text-brass-soft"><KeyRound className="size-3.5" /> You’re staying with us</p>
                  <p className="display mt-3 text-5xl">Room {r.roomNumber}</p>
                  <p className="mt-2 text-white/75">{r.typeName} · until {fmtDate(r.checkOut, "EEEE d MMM")}</p>
                </div>
                <span className="glass-dark inline-flex items-center gap-2 self-start rounded-full px-4 py-2 text-sm sm:self-auto">Requests, dining & bill <ArrowRight className="size-4" /></span>
              </div>
            </Link>
          ))}
          <Section title="Upcoming" items={upcoming} empty="No upcoming stays." />
          <Section title="Past & cancelled" items={past} empty="Nothing here yet." />
        </div>
      )}
    </>
  );
}

function Section({ title, items, empty }: { title: string; items: Reservation[]; empty: string }) {
  return (
    <section>
      <h2 className="mb-4 font-display text-3xl text-ink">{title}</h2>
      {!items.length ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="grid gap-3">
          {items.map((r) => (
            <Link key={r.id} href={`/account/reservations/${r.id}`} className="surface flex items-center gap-4 p-3 pr-5 transition-colors hover:border-brass/40">
              <div className="relative size-20 shrink-0 overflow-hidden rounded-xl bg-muted">
                {r.image && <Image src={r.image} alt="" fill sizes="80px" className="object-cover" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium">{r.typeName}</p>
                  <StatusBadge status={r.status} />
                </div>
                <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground"><CalendarDays className="size-3.5" /> {fmtDate(r.checkIn, "d MMM")} – {fmtDate(r.checkOut, "d MMM yyyy")} · {plural(r.nights, "night")}</p>
                <p className="mt-0.5 font-mono text-xs text-muted-foreground">{r.code}</p>
              </div>
              <p className="hidden font-display text-2xl text-ink sm:block">{inr(r.grandTotal)}</p>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
