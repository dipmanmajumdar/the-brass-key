"use client";

import Link from "next/link";
import useSWR from "swr";
import { Logo } from "@/components/shared/logo";
import { fetcher } from "@/lib/api";

type PublicConfig = { hotel_name: string; hotel_address: string; hotel_phone: string; hotel_email: string; check_in_time: string; check_out_time: string };

export function Footer() {
  const { data } = useSWR<PublicConfig>("/system/public", fetcher);
  return (
    <footer className="no-print mt-24 bg-ink text-white/70">
      <div className="mx-auto grid max-w-6xl gap-10 px-6 py-14 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div className="grid content-start gap-4">
          <Logo tone="light" />
          <p className="max-w-xs text-sm leading-relaxed">A heritage boutique hotel where teak, brass and old-Calcutta hospitality meet quiet modern comfort.</p>
        </div>
        <div className="grid content-start gap-2 text-sm">
          <p className="eyebrow !text-brass">Stay</p>
          <Link href="/rooms" className="hover:text-white">Rooms & suites</Link>
          <Link href="/offers" className="hover:text-white">Offers & packages</Link>
          <Link href="/dining" className="hover:text-white">Brass & Bloom</Link>
          <Link href="/reviews" className="hover:text-white">Guest stories</Link>
        </div>
        <div className="grid content-start gap-2 text-sm">
          <p className="eyebrow !text-brass">Your account</p>
          <Link href="/account" className="hover:text-white">Manage a booking</Link>
          <Link href="/account/support" className="hover:text-white">Help & complaints</Link>
          <Link href="/register" className="hover:text-white">Create an account</Link>
          <Link href="/login" className="hover:text-white">Staff sign-in</Link>
        </div>
        <div className="grid content-start gap-2 text-sm">
          <p className="eyebrow !text-brass">Visit</p>
          <p>{data?.hotel_address ?? "Park Street, Kolkata"}</p>
          {data && <p>{data.hotel_phone}</p>}
          {data && <p>Check-in {data.check_in_time} · Check-out {data.check_out_time}</p>}
        </div>
      </div>
      <div className="brass-rule opacity-40" />
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-6 py-6 text-xs text-white/45 sm:flex-row sm:justify-between">
        <p>© {new Date().getFullYear()} The Brass Key Hotel Management System</p>
        <p>Software Engineering project · Payments run on a sandbox gateway</p>
      </div>
    </footer>
  );
}
