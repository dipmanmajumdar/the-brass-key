import Link from "next/link";
import { cn } from "@/lib/utils";

/** Brass key mark drawn as a simple, crisp SVG. */
export function KeyMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-7", className)} fill="none">
      <circle cx="11" cy="16" r="6.5" stroke="currentColor" strokeWidth="2" />
      <circle cx="11" cy="16" r="2.2" fill="currentColor" />
      <path d="M17.5 16H29M24 16v4.5M27.5 16v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ href = "/", tone = "dark", className }: { href?: string; tone?: "dark" | "light"; className?: string }) {
  return (
    <Link href={href} className={cn("group inline-flex items-center gap-2.5", className)} aria-label="The Brass Key — home">
      <span className={cn("flex size-9 items-center justify-center rounded-full bg-gradient-to-br from-brass to-brass-deep text-white shadow-md transition-transform duration-500 group-hover:rotate-[-20deg]")}>
        <KeyMark className="size-5" />
      </span>
      <span className={cn("font-display text-[1.35rem] leading-none font-semibold tracking-tight", tone === "light" ? "text-white" : "text-ink")}>
        The Brass Key
      </span>
    </Link>
  );
}
