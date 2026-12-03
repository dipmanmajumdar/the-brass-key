"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Field, formValues } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { LoadingBlock } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { SearchInput } from "@/components/console/toolbar";
import { api, fetcher } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ID_TYPES, idFormat } from "@/lib/constants";
import { fmtDate, inr } from "@/lib/format";
import type { Paginated, User } from "@/lib/types";

type GuestRow = User & { stays: number; upcoming: number };
type GuestDetail = { user: User; reservations: { id: string; code: string; checkIn: string; checkOut: string; status: string; grandTotal: number }[] };

function GuestsInner() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(useSearchParams().get("open"));
  const [creating, setCreating] = useState(false);
  const { data, mutate } = useSWR<Paginated<GuestRow>>(`/guests?pageSize=50${q ? `&q=${encodeURIComponent(q)}` : ""}`, fetcher, { keepPreviousData: true });
  return (
    <Gate perms={["guests.read"]}>
      <PageHeader eyebrow="Guests" title="Guest records" description="Profiles, contact details, identification and stay history." actions={can("guests.write") && <Button onClick={() => setCreating(true)}><UserPlus /> New guest</Button>} />
      <SearchInput value={q} onChange={setQ} placeholder="Name, email or mobile" className="mb-4 max-w-sm" />
      <DataTable rows={data?.items} rowKey={(g) => g.id} onRowClick={(g) => setOpen(g.id)} empty="No guests found" columns={[
        { key: "n", header: "Guest", cell: (g) => <div><p className="font-medium">{g.fullName}</p><p className="text-xs text-muted-foreground">{g.email}</p></div> },
        { key: "m", header: "Mobile", cell: (g) => g.mobile, hideOnMobile: true },
        { key: "c", header: "City", cell: (g) => [g.city, g.country].filter(Boolean).join(", "), hideOnMobile: true },
        { key: "s", header: "Stays", cell: (g) => <span>{g.stays}{g.upcoming ? <span className="ml-1 text-xs text-brass-deep">+{g.upcoming} upcoming</span> : null}</span> },
        { key: "v", header: "Status", cell: (g) => <div className="flex gap-1"><StatusBadge status={g.accountStatus} />{g.verificationStatus !== "VERIFIED" && <StatusBadge status="PENDING">Unverified</StatusBadge>}</div> },
      ]} />
      <GuestSheet id={open} onClose={() => setOpen(null)} onSaved={() => void mutate()} />
      <CreateGuest open={creating} onClose={() => setCreating(false)} onSaved={() => void mutate()} />
    </Gate>
  );
}

function GuestSheet({ id, onClose, onSaved }: { id: string | null; onClose: () => void; onSaved: () => void }) {
  const { can } = useAuth();
  const { data, mutate } = useSWR<GuestDetail>(id ? `/guests/${id}` : null, fetcher);
  const [status, setStatus] = useState("");
  const save = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = formValues(e.currentTarget);
    try {
      await api(`/guests/${id}`, { method: "PATCH", body: { fullName: v.fullName, email: v.email, mobile: v.mobile, address: v.address, city: v.city, country: v.country, ...(status ? { accountStatus: status } : {}) } });
      toast.success("Guest record updated");
      void mutate(); onSaved();
    } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        {!data ? <div className="p-6"><LoadingBlock /></div> : (
          <>
            <SheetHeader>
              <SheetTitle className="font-display text-3xl font-normal">{data.user.fullName}</SheetTitle>
              <SheetDescription>Guest ID {data.user.id.slice(0, 8).toUpperCase()} · since {fmtDate(data.user.createdAt, "MMM yyyy")} · ID {data.user.idType ? `${data.user.idType} ${data.user.idNumber}` : "not on file"}</SheetDescription>
            </SheetHeader>
            <form key={data.user.id} onSubmit={save} className="grid gap-3 px-4 sm:grid-cols-2">
              <Field label="Full name" className="sm:col-span-2">{(i) => <Input id={i} name="fullName" defaultValue={data.user.fullName} disabled={!can("guests.write")} />}</Field>
              <Field label="Email">{(i) => <Input id={i} name="email" defaultValue={data.user.email} disabled={!can("guests.write")} />}</Field>
              <Field label="Mobile">{(i) => <Input id={i} name="mobile" defaultValue={data.user.mobile} disabled={!can("guests.write")} />}</Field>
              <Field label="Address" className="sm:col-span-2">{(i) => <Input id={i} name="address" defaultValue={data.user.address} disabled={!can("guests.write")} />}</Field>
              <Field label="City">{(i) => <Input id={i} name="city" defaultValue={data.user.city} disabled={!can("guests.write")} />}</Field>
              <Field label="Country">{(i) => <Input id={i} name="country" defaultValue={data.user.country} disabled={!can("guests.write")} />}</Field>
              <Field label="Account status">{() => (
                <Select value={status || data.user.accountStatus} onValueChange={setStatus} disabled={!can("guests.write")}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{["ACTIVE", "INACTIVE", "BLOCKED"].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                </Select>
              )}</Field>
              {can("guests.write") && <Button type="submit" className="self-end">Save</Button>}
            </form>
            <div className="px-4 pt-6 pb-8">
              <p className="mb-2 text-sm font-medium">Stay history</p>
              <ul className="divide-y rounded-2xl border text-sm">
                {data.reservations.map((r) => (
                  <li key={r.id}><Link href={`/console/reservations/${r.id}`} className="flex flex-wrap items-center gap-2 px-3 py-2.5 hover:bg-muted/40"><span className="font-mono text-xs">{r.code}</span> {fmtDate(r.checkIn, "d MMM yy")} → {fmtDate(r.checkOut, "d MMM yy")} <StatusBadge status={r.status} /><span className="ml-auto tabular-nums">{inr(r.grandTotal)}</span></Link></li>
                ))}
                {!data.reservations.length && <li className="px-3 py-3 text-muted-foreground">No reservations</li>}
              </ul>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function CreateGuest({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [idType, setIdType] = useState("");
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = formValues(e.currentTarget);
    try {
      const res = await api<{ temporaryPassword?: string }>("/guests", { body: { fullName: v.fullName, email: v.email, mobile: v.mobile.replace(/[\s-]/g, ""), address: v.address, city: v.city, country: v.country || "India", ...(idType && v.idNumber ? { idType, idNumber: v.idNumber } : {}) } });
      toast.success("Guest created", { description: res.temporaryPassword ? `Temporary password: ${res.temporaryPassword} — share it with the guest.` : undefined, duration: 15000 });
      onSaved(); onClose();
    } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit}>
          <DialogHeader><DialogTitle>New guest</DialogTitle><DialogDescription>A guest account is created with a temporary password.</DialogDescription></DialogHeader>
          <div className="my-5 grid gap-3 sm:grid-cols-2">
            <Field label="Full name" className="sm:col-span-2">{(i) => <Input id={i} name="fullName" required />}</Field>
            <Field label="Email">{(i) => <Input id={i} name="email" type="email" required />}</Field>
            <Field label="Mobile">{(i) => <Input id={i} name="mobile" required />}</Field>
            <Field label="Address" className="sm:col-span-2">{(i) => <Input id={i} name="address" />}</Field>
            <Field label="City">{(i) => <Input id={i} name="city" />}</Field>
            <Field label="Country">{(i) => <Input id={i} name="country" defaultValue="India" />}</Field>
            <Field label="ID type">{() => (<Select value={idType} onValueChange={setIdType}><SelectTrigger className="w-full"><SelectValue placeholder="Optional" /></SelectTrigger><SelectContent>{ID_TYPES.map((t) => <SelectItem key={t.v} value={t.v}>{t.l}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="ID number">{(i) => <Input id={i} name="idNumber" disabled={!idType} placeholder={idFormat(idType)?.example} />}</Field>
          </div>
          <DialogFooter><Button type="submit">Create guest</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function GuestsPage() {
  return <Suspense fallback={null}><GuestsInner /></Suspense>;
}
