"use client";

import { useState } from "react";
import { CreditCard, Landmark, Smartphone, Wallet } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "./field";
import { cn } from "@/lib/utils";

export type PaymentMethod = "CARD" | "UPI" | "NET_BANKING" | "CASH";
export type PaymentInput = { method: PaymentMethod; cardNumber?: string; cardExpiry?: string; cardName?: string; upiId?: string; bank?: string };

const METHODS: { key: PaymentMethod; label: string; icon: React.ElementType }[] = [
  { key: "CARD", label: "Card", icon: CreditCard },
  { key: "UPI", label: "UPI", icon: Smartphone },
  { key: "NET_BANKING", label: "Net banking", icon: Landmark },
  { key: "CASH", label: "Cash", icon: Wallet },
];

/**
 * Collects payment details for the sandbox gateway. Card numbers are sent once for authorisation and
 * only the last four digits are stored.
 */
export function PaymentForm({ value, onChange, allowCash = false }: { value: PaymentInput; onChange: (v: PaymentInput) => void; allowCash?: boolean }) {
  const [showHelp, setShowHelp] = useState(false);
  const methods = METHODS.filter((m) => allowCash || m.key !== "CASH");
  const set = (patch: Partial<PaymentInput>) => onChange({ ...value, ...patch });
  return (
    <div className="grid gap-4">
      <div className={cn("grid gap-2", methods.length === 4 ? "grid-cols-4" : "grid-cols-3")}>
        {methods.map((m) => (
          <button
            key={m.key}
            type="button"
            onClick={() => set({ method: m.key })}
            className={cn(
              "flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-medium transition-all",
              value.method === m.key ? "border-brass bg-brass-soft/60 text-ink shadow-sm" : "hover:border-brass/40 hover:bg-muted/50 text-muted-foreground",
            )}
          >
            <m.icon className="size-4" />
            {m.label}
          </button>
        ))}
      </div>
      {value.method === "CARD" && (
        <div className="grid grid-cols-6 gap-3">
          <Field label="Card number" className="col-span-6">
            {(id) => (
              <Input id={id} inputMode="numeric" autoComplete="cc-number" placeholder="4242 4242 4242 4242" value={value.cardNumber ?? ""}
                onChange={(e) => set({ cardNumber: e.target.value.replace(/[^\d ]/g, "").slice(0, 23) })} required />
            )}
          </Field>
          <Field label="Name on card" className="col-span-4">
            {(id) => <Input id={id} autoComplete="cc-name" value={value.cardName ?? ""} onChange={(e) => set({ cardName: e.target.value })} required />}
          </Field>
          <Field label="Expiry" className="col-span-2">
            {(id) => (
              <Input id={id} placeholder="MM/YY" autoComplete="cc-exp" value={value.cardExpiry ?? ""} required
                onChange={(e) => {
                  let v = e.target.value.replace(/[^\d]/g, "").slice(0, 4);
                  if (v.length > 2) v = `${v.slice(0, 2)}/${v.slice(2)}`;
                  set({ cardExpiry: v });
                }} />
            )}
          </Field>
        </div>
      )}
      {value.method === "UPI" && (
        <Field label="UPI ID" hint="A collect request is sent to this UPI ID">
          {(id) => <Input id={id} placeholder="name@okaxis" value={value.upiId ?? ""} onChange={(e) => set({ upiId: e.target.value.trim() })} required />}
        </Field>
      )}
      {value.method === "NET_BANKING" && (
        <Field label="Bank">
          {() => (
            <Select value={value.bank} onValueChange={(bank) => set({ bank })}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Choose your bank" /></SelectTrigger>
              <SelectContent>
                {["State Bank of India", "HDFC Bank", "ICICI Bank", "Axis Bank", "Kotak Mahindra Bank"].map((b) => (
                  <SelectItem key={b} value={b}>{b}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
      )}
      {value.method === "CASH" && <p className="rounded-xl bg-muted px-3 py-2.5 text-sm text-muted-foreground">Record cash received at the desk.</p>}
      <div className="text-xs text-muted-foreground">
        <button type="button" className="underline underline-offset-4" onClick={() => setShowHelp((s) => !s)}>
          Sandbox payment gateway — no real money moves
        </button>
        {showHelp && (
          <ul className="mt-2 list-disc space-y-0.5 pl-4">
            <li>Card 4242 4242 4242 4242, any future expiry → approved</li>
            <li>Card 4000 0000 0000 0002 → declined by bank</li>
            <li>UPI IDs starting with “fail” → declined</li>
          </ul>
        )}
      </div>
    </div>
  );
}

export const emptyPayment: PaymentInput = { method: "CARD" };
