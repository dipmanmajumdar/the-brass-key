import Link from "next/link";
import Image from "next/image";
import { BedDouble, Maximize2, Star, Users } from "lucide-react";
import { inr } from "@/lib/format";
import type { RoomType } from "@/lib/types";
import { cn } from "@/lib/utils";

export function RoomCard({ room, href, price, priceNote, footer, className }: { room: RoomType; href: string; price?: number; priceNote?: string; footer?: React.ReactNode; className?: string }) {
  return (
    <article className={cn("group surface flex flex-col overflow-hidden transition-all duration-500 hover:-translate-y-1 hover:shadow-[0_30px_60px_-30px_oklch(0.2_0.01_70/0.45)]", className)}>
      <Link href={href} className="relative block aspect-[4/3] overflow-hidden">
        <Image src={room.images[0]} alt={room.name} fill sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw" className="object-cover transition-transform duration-[1.2s] ease-out group-hover:scale-[1.06]" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
        {room.rating && (
          <span className="glass-dark absolute top-3 left-3 flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-white">
            <Star className="size-3 fill-brass text-brass" /> {room.rating.average.toFixed(1)}
            <span className="text-white/60">({room.rating.count})</span>
          </span>
        )}
        <p className="absolute bottom-3 left-4 font-display text-2xl text-white drop-shadow">{room.name}</p>
      </Link>
      <div className="flex flex-1 flex-col gap-4 p-5">
        <p className="text-sm text-muted-foreground">{room.tagline}</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-foreground/70">
          <span className="flex items-center gap-1.5"><Users className="size-3.5 text-brass-deep" /> Up to {room.capacity}</span>
          <span className="flex items-center gap-1.5"><BedDouble className="size-3.5 text-brass-deep" /> {room.bedType}</span>
          <span className="flex items-center gap-1.5"><Maximize2 className="size-3.5 text-brass-deep" /> {room.sizeSqm} m²</span>
        </div>
        <div className="mt-auto flex items-end justify-between gap-3 border-t pt-4">
          <div>
            <p className="text-[0.7rem] tracking-wider text-muted-foreground uppercase">{priceNote ?? "From"}</p>
            <p className="font-display text-[1.65rem] leading-none text-ink">
              {inr(price ?? room.baseRate)}
              <span className="ml-1 font-sans text-xs text-muted-foreground">/ night</span>
            </p>
          </div>
          {footer}
        </div>
      </div>
    </article>
  );
}
