"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/shared/field";
import { Spinner } from "@/components/shared/states";
import { AuthShell } from "@/components/site/auth-shell";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

const DEMO = [
  { role: "Guest", email: "guest@brasskey.test" },
  { role: "Receptionist", email: "reception@brasskey.test" },
  { role: "Housekeeping", email: "housekeeping@brasskey.test" },
  { role: "Restaurant", email: "restaurant@brasskey.test" },
  { role: "Maintenance", email: "maintenance@brasskey.test" },
  { role: "Manager", email: "manager@brasskey.test" },
  { role: "Administrator", email: "admin@brasskey.test" },
];
const DEMO_PASSWORD = "BrassKey@2026";

function LoginInner() {
  const { login } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get("next");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const signIn = async (id: string, pw: string) => {
    setBusy(true);
    setError("");
    try {
      const user = await login(id, pw);
      toast.success(`Welcome back, ${user.fullName.split(" ")[0]}`);
      router.push(next && next.startsWith("/") ? next : user.role === "GUEST" ? "/account" : "/console");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to manage your stays — or to the staff console.">
      <form onSubmit={(e) => { e.preventDefault(); void signIn(identifier, password); }} className="grid gap-4">
        <Field label="Email or mobile number">{(id) => <Input id={id} autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required className="h-11" />}</Field>
        <Field label="Password">{(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required className="h-11" />}</Field>
        {error && <p className="rounded-xl bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{error}</p>}
        <Button type="submit" size="xl" disabled={busy} className="h-12">{busy && <Spinner />} Sign in</Button>
        <p className="text-center text-sm text-muted-foreground">New here? <Link href={`/register${next ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-brass-deep hover:underline">Create a guest account</Link></p>
      </form>
      <div className="mt-10 rounded-2xl border border-dashed border-brass/40 bg-brass-soft/25 p-4">
        <p className="text-xs font-semibold tracking-wider text-brass-deep uppercase">Demo accounts</p>
        <p className="mt-1 text-xs text-muted-foreground">One click signs in as each role. Password for all: <code className="font-mono">{DEMO_PASSWORD}</code></p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {DEMO.map((d) => (
            <button key={d.email} type="button" disabled={busy} onClick={() => signIn(d.email, DEMO_PASSWORD)}
              className={cn("rounded-full border bg-card px-3 py-1.5 text-xs transition-colors hover:border-brass hover:bg-brass-soft/60 disabled:opacity-50")}>
              {d.role}
            </button>
          ))}
        </div>
      </div>
    </AuthShell>
  );
}

export default function LoginPage() {
  return <Suspense fallback={null}><LoginInner /></Suspense>;
}
