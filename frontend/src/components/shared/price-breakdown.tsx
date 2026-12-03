import { inr, plural } from "@/lib/format";
import type { Quote } from "@/lib/types";
import { cn } from "@/lib/utils";

export function PriceBreakdown({ quote, className, compact = false }: { quote: Quote; className?: string; compact?: boolean }) {
  const rates = new Map<string, { count: number; rate: number }>();
  for (const n of quote.nightly) {
    const k = `${n.label}|${n.rate}`;
    rates.set(k, { count: (rates.get(k)?.count ?? 0) + 1, rate: n.rate });
  }
  return (
    <div className={cn("grid gap-2 text-sm", className)}>
      {[...rates.entries()].map(([k, v]) => (
        <Row key={k} label={`${inr(v.rate)} × ${plural(v.count, "night")}${compact ? "" : ` · ${k.split("|")[0]}`}`} value={inr(v.rate * v.count, true)} />
      ))}
      {quote.extraPersonTotal > 0 && <Row label="Extra adult charge" value={inr(quote.extraPersonTotal, true)} />}
      {quote.discountLines.map((d) => (
        <Row key={d.label} label={d.label} value={`− ${inr(d.amount, true)}`} className="text-patina" />
      ))}
      {quote.taxLines.map((t) => (
        <Row key={t.code} label={`${t.name}${t.calc === "PERCENT" ? ` (${t.rate}%)` : ""}`} value={inr(t.amount, true)} className="text-muted-foreground" />
      ))}
      <div className="my-1 h-px bg-border" />
      <Row label="Total" value={inr(quote.grandTotal, true)} className="text-base font-semibold text-ink" />
      <Row label={quote.depositRequired >= quote.grandTotal ? "Payable now (prepaid rate)" : "Deposit to guarantee"} value={inr(quote.depositRequired, true)} className="text-brass-deep" />
    </div>
  );
}

function Row({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4", className)}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}
