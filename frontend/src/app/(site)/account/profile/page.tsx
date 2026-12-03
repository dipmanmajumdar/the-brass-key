"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Field, formValues } from "@/components/shared/field";
import { Spinner } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { VerifyBanner } from "@/components/site/verify-banner";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ID_TYPES, idFormat } from "@/lib/constants";
import { fmtDate } from "@/lib/format";
import type { User } from "@/lib/types";

export default function ProfilePage() {
  const { user, setUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [idType, setIdType] = useState(user?.idType ?? "");
  if (!user) return null;

  const save = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = formValues(e.currentTarget);
    setBusy(true);
    setErrors({});
    try {
      const body: Record<string, unknown> = { fullName: v.fullName, email: v.email, mobile: v.mobile.replace(/[\s-]/g, ""), address: v.address, city: v.city, country: v.country };
      if (v.idNumber) Object.assign(body, { idType, idNumber: v.idNumber });
      const res = await api<{ user: User }>("/auth/profile", { method: "PATCH", body });
      setUser(res.user);
      toast.success(res.user.email !== user.email ? "Saved. Verify your new email with the code in your notifications." : "Profile saved");
    } catch (err) {
      setErrors({ ...((err as ApiError).details?.fields ?? {}), _: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const setPref = async (patch: Partial<User["preferences"]>) => {
    try {
      const res = await api<{ user: User }>("/auth/profile", { method: "PATCH", body: { preferences: patch } });
      setUser(res.user);
      toast.success("Preferences updated");
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  return (
    <div className="grid gap-8">
      <VerifyBanner />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow mb-2">Profile</p>
          <h1 className="display text-4xl text-ink">Your details</h1>
        </div>
        <p className="text-sm text-muted-foreground">Guest ID <span className="font-mono">{user.id.slice(0, 8).toUpperCase()}</span> · member since {fmtDate(user.createdAt, "MMM yyyy")} · <StatusBadge status={user.verificationStatus} /></p>
      </div>

      <form onSubmit={save} className="surface grid gap-4 p-6 sm:grid-cols-2 sm:p-8">
        <Field label="Full name" error={errors.fullName} className="sm:col-span-2">{(id) => <Input id={id} name="fullName" defaultValue={user.fullName} required />}</Field>
        <Field label="Email" error={errors.email} hint="Changing it requires re-verification">{(id) => <Input id={id} name="email" type="email" defaultValue={user.email} required />}</Field>
        <Field label="Mobile" error={errors.mobile}>{(id) => <Input id={id} name="mobile" defaultValue={user.mobile} required />}</Field>
        <Field label="Address" className="sm:col-span-2">{(id) => <Input id={id} name="address" defaultValue={user.address} />}</Field>
        <Field label="City">{(id) => <Input id={id} name="city" defaultValue={user.city} />}</Field>
        <Field label="Country">{(id) => <Input id={id} name="country" defaultValue={user.country} />}</Field>
        <Field label="ID document" hint={user.idNumber ? `On file: ${user.idNumber}` : "Needed at check-in"}>
          {() => (
            <Select value={idType} onValueChange={setIdType}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Choose type" /></SelectTrigger>
              <SelectContent>{ID_TYPES.map((t) => <SelectItem key={t.v} value={t.v}>{t.l}</SelectItem>)}</SelectContent>
            </Select>
          )}
        </Field>
        <Field label="ID number" hint={`${idFormat(idType)?.hint ? idFormat(idType)!.hint + " · " : ""}leave blank to keep the current one`} error={errors.idNumber}>{(id) => <Input id={id} name="idNumber" placeholder={idFormat(idType)?.example ?? "Enter to update"} />}</Field>
        {errors._ && <p className="rounded-xl bg-destructive/5 px-3 py-2 text-sm text-destructive sm:col-span-2">{errors._}</p>}
        <Button type="submit" disabled={busy} className="justify-self-start">{busy && <Spinner />} Save details</Button>
      </form>

      <div className="grid gap-8 lg:grid-cols-2">
        <section className="surface p-6 sm:p-8">
          <h2 className="font-display text-2xl text-ink">Communication & stay preferences</h2>
          <div className="mt-5 grid gap-4">
            {([
              ["emailNotifications", "Email updates", "Booking confirmations, receipts and reminders"],
              ["smsNotifications", "SMS updates", "Arrival-day messages"],
              ["marketing", "Offers & news", "Seasonal packages, at most twice a month"],
            ] as const).map(([k, t, d]) => (
              <label key={k} className="flex items-center justify-between gap-4">
                <span><span className="block text-sm font-medium">{t}</span><span className="text-xs text-muted-foreground">{d}</span></span>
                <Switch checked={user.preferences[k]} onCheckedChange={(v) => setPref({ [k]: v })} />
              </label>
            ))}
            <Field label="Pillow preference">{(id) => <Input id={id} defaultValue={user.preferences.pillowType ?? ""} onBlur={(e) => e.target.value !== (user.preferences.pillowType ?? "") && setPref({ pillowType: e.target.value })} placeholder="e.g. Soft feather" />}</Field>
            <Field label="Dietary notes">{(id) => <Input id={id} defaultValue={user.preferences.dietary ?? ""} onBlur={(e) => e.target.value !== (user.preferences.dietary ?? "") && setPref({ dietary: e.target.value })} placeholder="e.g. Vegetarian, no peanuts" />}</Field>
          </div>
        </section>
        <PasswordForm />
      </div>
    </div>
  );
}

function PasswordForm() {
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const v = formValues(form);
    if (v.newPassword !== v.confirm) return toast.error("New passwords do not match");
    setBusy(true);
    try {
      await api("/auth/change-password", { body: { currentPassword: v.currentPassword, newPassword: v.newPassword } });
      toast.success("Password changed");
      form.reset();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="surface grid content-start gap-4 p-6 sm:p-8">
      <h2 className="font-display text-2xl text-ink">Password</h2>
      <Field label="Current password">{(id) => <Input id={id} name="currentPassword" type="password" autoComplete="current-password" required />}</Field>
      <Field label="New password" hint="8+ characters with a letter and a number">{(id) => <Input id={id} name="newPassword" type="password" autoComplete="new-password" required minLength={8} />}</Field>
      <Field label="Confirm new password">{(id) => <Input id={id} name="confirm" type="password" autoComplete="new-password" required />}</Field>
      <Button type="submit" variant="outline" disabled={busy} className="justify-self-start">{busy && <Spinner />} Change password</Button>
    </form>
  );
}
