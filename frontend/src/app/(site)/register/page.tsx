"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, formValues } from "@/components/shared/field";
import { Spinner } from "@/components/shared/states";
import { AuthShell } from "@/components/site/auth-shell";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ID_TYPES, idFormat } from "@/lib/constants";


function RegisterInner() {
  const { register } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get("next");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [idType, setIdType] = useState<string>("");

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = formValues(e.currentTarget);
    if (v.password !== v.confirm) return setErrors({ confirm: "Passwords do not match" });
    setBusy(true);
    setErrors({});
    try {
      const user = await register({
        fullName: v.fullName, email: v.email, mobile: v.mobile.replace(/[\s-]/g, ""), password: v.password, address: v.address, city: v.city, country: v.country || "India",
        ...(idType && v.idNumber ? { idType, idNumber: v.idNumber } : {}),
      });
      toast.success(`Welcome, ${user.fullName.split(" ")[0]}! Check your notifications for the verification code.`);
      router.push(next && next.startsWith("/") ? next : "/account");
    } catch (err) {
      const e2 = err as ApiError;
      setErrors(e2.details?.fields ? { ...e2.details.fields } : { _: e2.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Create your account" subtitle="Book faster, manage reservations and request anything during your stay.">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" error={errors.fullName} className="sm:col-span-2">{(id) => <Input id={id} name="fullName" autoComplete="name" required minLength={2} />}</Field>
        <Field label="Email" error={errors.email}>{(id) => <Input id={id} name="email" type="email" autoComplete="email" required />}</Field>
        <Field label="Mobile number" error={errors.mobile}>{(id) => <Input id={id} name="mobile" type="tel" autoComplete="tel" placeholder="98300 12345" required />}</Field>
        <Field label="Password" hint="8+ characters with a letter and a number" error={errors.password}>{(id) => <Input id={id} name="password" type="password" autoComplete="new-password" required minLength={8} />}</Field>
        <Field label="Confirm password" error={errors.confirm}>{(id) => <Input id={id} name="confirm" type="password" autoComplete="new-password" required />}</Field>
        <Field label="Address" error={errors.address} className="sm:col-span-2">{(id) => <Input id={id} name="address" autoComplete="street-address" />}</Field>
        <Field label="City">{(id) => <Input id={id} name="city" autoComplete="address-level2" />}</Field>
        <Field label="Country">{(id) => <Input id={id} name="country" defaultValue="India" autoComplete="country-name" />}</Field>
        <Field label="ID document (optional)" error={errors.idType}>
          {() => (
            <Select value={idType} onValueChange={setIdType}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Choose type" /></SelectTrigger>
              <SelectContent>{ID_TYPES.map((t) => <SelectItem key={t.v} value={t.v}>{t.l}</SelectItem>)}</SelectContent>
            </Select>
          )}
        </Field>
        <Field label="ID number" hint={idFormat(idType) ? `${idFormat(idType)!.hint} · speeds up check-in` : "Speeds up check-in"} error={errors.idNumber}>{(id) => <Input id={id} name="idNumber" disabled={!idType} placeholder={idFormat(idType)?.example} />}</Field>
        {errors._ && <p className="rounded-xl bg-destructive/5 px-3 py-2 text-sm text-destructive sm:col-span-2" role="alert">{errors._}</p>}
        <Button type="submit" size="xl" disabled={busy} className="h-12 sm:col-span-2">{busy && <Spinner />} Create account</Button>
        <p className="text-center text-sm text-muted-foreground sm:col-span-2">Already have an account? <Link href={`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-brass-deep hover:underline">Sign in</Link></p>
      </form>
    </AuthShell>
  );
}

export default function RegisterPage() {
  return <Suspense fallback={null}><RegisterInner /></Suspense>;
}
