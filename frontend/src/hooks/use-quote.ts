"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import type { Quote } from "@/lib/types";

export type QuoteParams = { roomTypeId: number; checkIn: string; checkOut: string; adults: number; children: number; ratePlan: "FLEXIBLE" | "NON_REFUNDABLE"; offerCode?: string | null };

type Result = { key: string; quote: Quote | null; error: ApiError | null };

/** Live price quote from the server (rates, offers, taxes and deposit are all computed server-side). */
export function useQuote(params: QuoteParams | null) {
  const key = params ? JSON.stringify(params) : "";
  const [result, setResult] = useState<Result>({ key: "", quote: null, error: null });

  useEffect(() => {
    if (!key) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api<Quote>("/reservations/quote", { body: JSON.parse(key), signal: ctrl.signal })
        .then((quote) => setResult({ key, quote, error: null }))
        .catch((error) => !ctrl.signal.aborted && setResult({ key, quote: null, error: error as ApiError }));
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [key]);

  // Keep showing the previous quote while a new one loads, but never a stale error.
  const fresh = result.key === key;
  return { quote: key ? result.quote : null, error: fresh ? result.error : null, loading: !!key && !fresh };
}
