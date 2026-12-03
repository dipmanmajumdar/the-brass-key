"use client";

import { useState } from "react";
import { toast } from "sonner";
import { MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { User } from "@/lib/types";

export function VerifyBanner() {
  const { user, setUser } = useAuth();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  if (!user || user.verificationStatus === "VERIFIED") return null;
  const verify = async () => {
    setBusy(true);
    try {
      const res = await api<{ user: User }>("/auth/verify", { body: { code } });
      setUser(res.user);
      toast.success("Email verified");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-brass/30 bg-brass-soft/40 p-4 sm:flex-row sm:items-center">
      <MailCheck className="size-5 shrink-0 text-brass-deep" />
      <div className="flex-1 text-sm">
        <p className="font-medium">Verify your email address</p>
        <p className="text-muted-foreground">Enter the 6-digit code from your notifications (bell icon). Email delivery is simulated in this deployment.</p>
      </div>
      <div className="flex gap-2">
        <Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="123456" inputMode="numeric" className="w-28 bg-card font-mono tracking-widest" />
        <Button onClick={verify} disabled={code.length !== 6 || busy}>Verify</Button>
        <Button variant="ghost" onClick={async () => { await api("/auth/resend-verification", { body: {} }); toast.success("A new code was sent to your notifications"); }}>Resend</Button>
      </div>
    </div>
  );
}
