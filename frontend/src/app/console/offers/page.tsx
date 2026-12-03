"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { api, fetcher } from "@/lib/api";
import { fmtDate, hotelToday, inr, label } from "@/lib/format";
import type { Offer } from "@/lib/types";

const TYPES = ["PROMO", "ROOM_PACKAGE", "MEAL_PACKAGE", "CORPORATE", "SEASONAL"];

export default function OffersAdminPage() {
  const { data, mutate } = useSWR<{ items: Offer[]; roomTypes: { id: number; name: string }[] }>("/offers/all", fetcher);
  const [editing, setEditing] = useState<Partial<Offer> | null>(null);
  const today = hotelToday();
  const toggle = async (o: Offer) => {
    try { await api(`/offers/${o.id}`, { method: "PATCH", body: { active: !o.active } }); void mutate(); } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Gate perms={["offers.manage"]}>
      <PageHeader eyebrow="Revenue" title="Offers & packages" description="Promotions, packages and corporate rates. Codes are validated live at booking against dates, length of stay, room and usage limits." actions={<Button onClick={() => setEditing({ offerType: "PROMO", discountType: "PERCENT", active: true, minNights: 1, eligibleRoomTypeIds: [], validFrom: today })}><Plus /> New offer</Button>} />
      <DataTable rows={data?.items} rowKey={(o) => o.id} columns={[
        { key: "c", header: "Code", cell: (o) => <span className="rounded-full bg-ink px-2.5 py-1 font-mono text-xs text-white">{o.code}</span> },
        { key: "n", header: "Offer", cell: (o) => <div><p className="font-medium">{o.name}</p><p className="text-xs text-muted-foreground">{label(o.offerType)}{o.minNights > 1 ? ` · min ${o.minNights} nights` : ""}</p></div> },
        { key: "d", header: "Discount", cell: (o) => (o.discountType === "PERCENT" ? `${o.discountValue}%` : inr(o.discountValue)) },
        { key: "v", header: "Valid", cell: (o) => <span className="text-xs">{fmtDate(o.validFrom, "d MMM yy")} – {fmtDate(o.validTo, "d MMM yy")}{o.validTo < today && <StatusBadge status="CLOSED" className="ml-1">Expired</StatusBadge>}</span> },
        { key: "u", header: "Used", cell: (o) => `${o.usedCount}${o.usageLimit ? ` / ${o.usageLimit}` : ""}`, hideOnMobile: true },
        { key: "a", header: "Active", cell: (o) => <Switch checked={o.active} onCheckedChange={() => toggle(o)} /> },
        { key: "e", header: "", cell: (o) => <Button size="sm" variant="ghost" onClick={() => setEditing(o)}><Pencil /></Button> },
      ]} />
      <OfferDialog offer={editing} roomTypes={data?.roomTypes ?? []} onClose={() => setEditing(null)} onDone={() => void mutate()} />
    </Gate>
  );
}

function OfferDialog({ offer, roomTypes, onClose, onDone }: { offer: Partial<Offer> | null; roomTypes: { id: number; name: string }[]; onClose: () => void; onDone: () => void }) {
  const [type, setType] = useState("");
  const [dtype, setDtype] = useState("");
  const [eligible, setEligible] = useState<number[] | null>(null);
  const reset = () => { setType(""); setDtype(""); setEligible(null); };
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      code: f.get("code"), name: f.get("name"), description: f.get("description"), offerType: type || offer?.offerType, discountType: dtype || offer?.discountType,
      discountValue: Number(f.get("discountValue")), validFrom: f.get("validFrom"), validTo: f.get("validTo"), minNights: Number(f.get("minNights")),
      eligibleRoomTypeIds: eligible ?? offer?.eligibleRoomTypeIds ?? [], usageLimit: f.get("usageLimit") ? Number(f.get("usageLimit")) : null, inclusions: f.get("inclusions"),
      image: f.get("image") || null, active: f.get("active") === "on",
    };
    try { await api(offer?.id ? `/offers/${offer.id}` : "/offers", { method: offer?.id ? "PATCH" : "POST", body }); toast.success(offer?.id ? "Offer updated" : "Offer created — opted-in guests notified"); onDone(); onClose(); reset(); } catch (err) { toast.error((err as Error).message); }
  };
  const elig = eligible ?? offer?.eligibleRoomTypeIds ?? [];
  return (
    <Dialog open={!!offer} onOpenChange={(o) => { if (!o) { onClose(); reset(); } }}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        {offer && (
          <form onSubmit={submit}>
            <DialogHeader><DialogTitle>{offer.id ? `Edit ${offer.code}` : "New offer"}</DialogTitle></DialogHeader>
            <div className="my-5 grid gap-3 sm:grid-cols-3">
              <Field label="Code">{(i) => <Input id={i} name="code" defaultValue={offer.code} required className="uppercase" />}</Field>
              <Field label="Name" className="sm:col-span-2">{(i) => <Input id={i} name="name" defaultValue={offer.name} required />}</Field>
              <Field label="Description" className="sm:col-span-3">{(i) => <Textarea id={i} name="description" defaultValue={offer.description} rows={2} />}</Field>
              <Field label="Type">{() => (<Select value={type || offer.offerType} onValueChange={setType}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{TYPES.map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}</SelectContent></Select>)}</Field>
              <Field label="Discount">{() => (<Select value={dtype || offer.discountType} onValueChange={setDtype}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="PERCENT">Percentage</SelectItem><SelectItem value="FIXED">Fixed ₹</SelectItem></SelectContent></Select>)}</Field>
              <Field label="Value">{(i) => <Input id={i} name="discountValue" type="number" min={1} step="0.01" defaultValue={offer.discountValue} required />}</Field>
              <Field label="Valid from (arrival)">{(i) => <Input id={i} name="validFrom" type="date" defaultValue={offer.validFrom} required />}</Field>
              <Field label="Valid to">{(i) => <Input id={i} name="validTo" type="date" defaultValue={offer.validTo} required />}</Field>
              <Field label="Minimum nights">{(i) => <Input id={i} name="minNights" type="number" min={1} defaultValue={offer.minNights} />}</Field>
              <Field label="Usage limit" hint="Blank = unlimited">{(i) => <Input id={i} name="usageLimit" type="number" min={1} defaultValue={offer.usageLimit ?? ""} />}</Field>
              <Field label="Inclusions" className="sm:col-span-2">{(i) => <Input id={i} name="inclusions" defaultValue={offer.inclusions} />}</Field>
              <Field label="Image URL" className="sm:col-span-3">{(i) => <Input id={i} name="image" type="url" defaultValue={offer.image ?? ""} />}</Field>
              <div className="sm:col-span-3">
                <p className="mb-1.5 text-[0.8rem] font-medium text-foreground/80">Eligible room types <span className="font-normal text-muted-foreground">(none selected = all rooms)</span></p>
                <div className="flex flex-wrap gap-3">{roomTypes.map((t) => <label key={t.id} className="flex items-center gap-1.5 text-sm"><Checkbox checked={elig.includes(t.id)} onCheckedChange={(c) => setEligible(c ? [...elig, t.id] : elig.filter((x) => x !== t.id))} /> {t.name}</label>)}</div>
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={offer.active} className="accent-[var(--brass)]" /> Active</label>
            </div>
            <DialogFooter><Button type="submit">Save offer</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
