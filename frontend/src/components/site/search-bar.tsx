"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CalendarDays, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { addDays, hotelToday, nightsBetween, plural } from "@/lib/format";
import { cn } from "@/lib/utils";

export type SearchValues = { checkIn: string; checkOut: string; adults: number; children: number };

export function defaultSearch(): SearchValues {
  const t = hotelToday();
  return { checkIn: addDays(t, 1), checkOut: addDays(t, 3), adults: 2, children: 0 };
}

export function SearchBar({ initial, onSearch, variant = "floating", className }: { initial?: Partial<SearchValues>; onSearch?: (v: SearchValues) => void; variant?: "floating" | "inline"; className?: string }) {
  const router = useRouter();
  const [v, setV] = useState<SearchValues>({ ...defaultSearch(), ...initial });
  const today = hotelToday();
  const nights = nightsBetween(v.checkIn, v.checkOut);
  const invalid = nights < 1 || v.checkIn < today;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (invalid) return;
    if (onSearch) return onSearch(v);
    const q = new URLSearchParams({ checkIn: v.checkIn, checkOut: v.checkOut, adults: String(v.adults), children: String(v.children) });
    router.push(`/rooms?${q}`);
  };

  const cell = "flex min-w-0 flex-1 flex-col gap-0.5 rounded-2xl px-4 py-2.5 transition-colors hover:bg-foreground/[0.04]";
  const lab = "flex items-center gap-1.5 text-[0.68rem] font-semibold tracking-[0.14em] text-muted-foreground uppercase";
  const input = "w-full bg-transparent text-[0.95rem] font-medium text-ink outline-none [color-scheme:light]";

  return (
    <form onSubmit={submit} className={cn(variant === "floating" ? "glass rounded-[1.75rem] p-2 shadow-[0_24px_60px_-20px_oklch(0.2_0.01_70/0.45)]" : "surface p-2", className)}>
      <div className="flex flex-col gap-1 md:flex-row md:items-center">
        <label className={cell}>
          <span className={lab}><CalendarDays className="size-3" /> Check in</span>
          <input type="date" className={input} min={today} value={v.checkIn} required
            onChange={(e) => {
              const checkIn = e.target.value;
              setV((p) => ({ ...p, checkIn, checkOut: p.checkOut <= checkIn ? addDays(checkIn, 1) : p.checkOut }));
            }} />
        </label>
        <span className="hidden h-8 w-px bg-border md:block" />
        <label className={cell}>
          <span className={lab}><CalendarDays className="size-3" /> Check out</span>
          <input type="date" className={input} min={addDays(v.checkIn, 1)} value={v.checkOut} required onChange={(e) => setV((p) => ({ ...p, checkOut: e.target.value }))} />
        </label>
        <span className="hidden h-8 w-px bg-border md:block" />
        <div className={cn(cell, "md:min-w-[17.5rem] md:flex-none")}>
          <span className={lab}><Users className="size-3" /> Guests</span>
          <div className="flex items-center gap-3 text-[0.95rem] font-medium">
            <Stepper value={v.adults} min={1} max={6} onChange={(adults) => setV((p) => ({ ...p, adults }))} label="adults" />
            <Stepper value={v.children} min={0} max={4} onChange={(children) => setV((p) => ({ ...p, children }))} label="children" />
          </div>
        </div>
        <Button type="submit" size="xl" disabled={invalid} className="m-1 h-12 md:h-14 md:px-7">
          <Search className="size-4" />
          <span>{nights > 0 ? `Search ${plural(nights, "night")}` : "Search"}</span>
        </Button>
      </div>
    </form>
  );
}

function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <button type="button" aria-label={`Fewer ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)} className="flex size-6 items-center justify-center rounded-full border text-sm leading-none disabled:opacity-30">−</button>
      <span className="min-w-[4.2rem] text-center text-sm tabular-nums">{value} {label === "adults" ? (value === 1 ? "adult" : "adults") : value === 1 ? "child" : "children"}</span>
      <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)} className="flex size-6 items-center justify-center rounded-full border text-sm leading-none disabled:opacity-30">+</button>
    </span>
  );
}
