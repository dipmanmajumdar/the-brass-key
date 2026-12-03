"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Loader2 } from "lucide-react";
import { API_URL } from "@/lib/api";

/**
 * The API runs on Render's free tier, which sleeps when idle and takes up to a minute to wake.
 * This pings the health endpoint on load and explains the delay if the server is waking up.
 */
export function ServerStatus() {
  const [state, setState] = useState<"checking" | "slow" | "ok" | "down">("checking");

  useEffect(() => {
    let cancelled = false;
    const slowTimer = setTimeout(() => !cancelled && setState((s) => (s === "checking" ? "slow" : s)), 2500);
    const attempt = async (n: number): Promise<void> => {
      try {
        const res = await fetch(`${API_URL}/api/health`, { cache: "no-store" });
        if (!res.ok) throw new Error();
        if (!cancelled) setState("ok");
      } catch {
        if (cancelled) return;
        if (n >= 12) return setState("down");
        await new Promise((r) => setTimeout(r, 5000));
        return attempt(n + 1);
      }
    };
    void attempt(0);
    return () => {
      cancelled = true;
      clearTimeout(slowTimer);
    };
  }, []);

  return (
    <AnimatePresence>
      {(state === "slow" || state === "down") && (
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 16 }}
          className="no-print glass fixed bottom-5 left-1/2 z-[100] flex w-[min(92vw,30rem)] -translate-x-1/2 items-center gap-3 rounded-2xl px-4 py-3 text-sm shadow-xl"
          role="status"
        >
          {state === "slow" ? <Loader2 className="size-4 shrink-0 animate-spin text-brass-deep" /> : <span className="size-2 shrink-0 rounded-full bg-destructive" />}
          <p className="text-foreground/80">
            {state === "slow"
              ? "Waking the hotel server — the free hosting tier sleeps when idle. This can take up to a minute the first time."
              : "The hotel server is not responding. Please refresh in a moment."}
          </p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
