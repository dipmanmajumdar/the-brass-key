"use client";

import Image from "next/image";
import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { LoadingBlock } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { api, fetcher } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";
import type { Room, RoomType } from "@/lib/types";

type Season = { id: number; roomTypeId: number; name: string; startDate: string; endDate: string; rate: number; active: boolean };
type AdminType = RoomType & { roomCount: number; seasons: Season[] };

export default function RoomTypesPage() {
  const { data, mutate } = useSWR<{ items: AdminType[] }>("/rooms/types-admin", fetcher);
  const { data: rooms, mutate: mutateRooms } = useSWR<{ items: Room[] }>("/rooms", fetcher);
  const [editing, setEditing] = useState<Partial<AdminType> | null>(null);
  const [season, setSeason] = useState<{ typeId: number; s?: Season } | null>(null);
  const [roomForm, setRoomForm] = useState<Partial<Room> | null>(null);

  const removeSeason = async (s: Season) => {
    if (!confirm(`Delete "${s.name}"?`)) return;
    try { await api(`/rooms/seasons/${s.id}`, { method: "DELETE" }); toast.success("Rate period deleted"); void mutate(); } catch (e) { toast.error((e as Error).message); }
  };
  const toggleRoom = async (r: Room) => {
    try { await api(`/rooms/${r.id}`, { method: "PATCH", body: { active: !r.active } }); toast.success(`Room ${r.number} ${r.active ? "deactivated" : "activated"}`); void mutateRooms(); } catch (e) { toast.error((e as Error).message); }
  };

  return (
    <Gate perms={["rooms.manage"]}>
      <PageHeader eyebrow="Inventory" title="Rooms & rates" description="Room categories, base and seasonal rates, and the physical room records used for availability." actions={<Button onClick={() => setEditing({ active: true, amenities: [], images: [] })}><Plus /> Room type</Button>} />
      {!data ? <LoadingBlock rows={5} /> : (
        <div className="grid gap-4">
          {data.items.map((t) => (
            <section key={t.id} className="surface p-5">
              <div className="flex flex-wrap items-start gap-4">
                {t.images[0] && <Image src={t.images[0]} alt="" width={80} height={80} className="size-20 rounded-xl object-cover" />}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><h2 className="font-display text-2xl text-ink">{t.name}</h2><span className="font-mono text-xs text-muted-foreground">{t.code}</span>{!t.active && <StatusBadge status="INACTIVE" />}</div>
                  <p className="text-sm text-muted-foreground">{inr(t.baseRate)} base · sleeps {t.capacity} · {t.bedType} · {t.sizeSqm} m² · {t.roomCount} rooms</p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setSeason({ typeId: t.id })}><Plus /> Rate period</Button>
                  <Button size="sm" variant="outline" onClick={() => setEditing(t)}><Pencil /> Edit</Button>
                </div>
              </div>
              {t.seasons.length > 0 && (
                <ul className="mt-4 grid gap-1.5 sm:grid-cols-2">
                  {t.seasons.map((s) => (
                    <li key={s.id} className="flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2 text-sm">
                      <span className="font-medium">{s.name}</span> {fmtDate(s.startDate, "d MMM yy")} – {fmtDate(s.endDate, "d MMM yy")} · {inr(s.rate)}
                      {!s.active && <StatusBadge status="INACTIVE" />}
                      <span className="ml-auto flex gap-1">
                        <Button size="icon-xs" variant="ghost" onClick={() => setSeason({ typeId: t.id, s })} aria-label="Edit"><Pencil /></Button>
                        <Button size="icon-xs" variant="ghost" onClick={() => removeSeason(s)} aria-label="Delete"><Trash2 /></Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}

      <div className="mt-10 mb-4 flex items-end justify-between">
        <h2 className="display text-3xl text-ink">Room records</h2>
        <Button size="sm" onClick={() => setRoomForm({ active: true })}><Plus /> Add room</Button>
      </div>
      <DataTable rows={rooms?.items} rowKey={(r) => r.id} columns={[
        { key: "n", header: "Room", cell: (r) => <span className="font-display text-xl">{r.number}</span> },
        { key: "t", header: "Type", cell: (r) => r.typeName },
        { key: "f", header: "Floor", cell: (r) => r.floor },
        { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
        { key: "a", header: "Active", cell: (r) => <Switch checked={r.active} onCheckedChange={() => toggleRoom(r)} aria-label="Active" /> },
        { key: "e", header: "", cell: (r) => <Button size="sm" variant="ghost" onClick={() => setRoomForm(r)}><Pencil /></Button> },
      ]} />

      <TypeDialog value={editing} onClose={() => setEditing(null)} onSaved={() => void mutate()} />
      <SeasonDialog value={season} onClose={() => setSeason(null)} onSaved={() => void mutate()} />
      <RoomDialog value={roomForm} types={data?.items ?? []} onClose={() => setRoomForm(null)} onSaved={() => { void mutateRooms(); void mutate(); }} />
    </Gate>
  );
}

function TypeDialog({ value, onClose, onSaved }: { value: Partial<AdminType> | null; onClose: () => void; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      code: f.get("code"), name: f.get("name"), tagline: f.get("tagline"), description: f.get("description"), baseRate: Number(f.get("baseRate")), capacity: Number(f.get("capacity")),
      bedType: f.get("bedType"), sizeSqm: Number(f.get("sizeSqm")), view: f.get("view"),
      amenities: String(f.get("amenities")).split(",").map((s) => s.trim()).filter(Boolean),
      images: String(f.get("images")).split(/\s+/).map((s) => s.trim()).filter(Boolean),
      active: f.get("active") === "on",
    };
    setBusy(true);
    try {
      await api(value?.id ? `/rooms/types/${value.id}` : "/rooms/types", { method: value?.id ? "PATCH" : "POST", body });
      toast.success("Room type saved");
      onSaved(); onClose();
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!value} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        {value && (
          <form onSubmit={submit}>
            <DialogHeader><DialogTitle>{value.id ? `Edit ${value.name}` : "New room type"}</DialogTitle></DialogHeader>
            <div className="my-5 grid gap-3 sm:grid-cols-3">
              <Field label="Code">{(id) => <Input id={id} name="code" defaultValue={value.code} required />}</Field>
              <Field label="Name" className="sm:col-span-2">{(id) => <Input id={id} name="name" defaultValue={value.name} required />}</Field>
              <Field label="Tagline" className="sm:col-span-3">{(id) => <Input id={id} name="tagline" defaultValue={value.tagline} />}</Field>
              <Field label="Description" className="sm:col-span-3">{(id) => <Textarea id={id} name="description" defaultValue={value.description} rows={3} />}</Field>
              <Field label="Base rate (₹)">{(id) => <Input id={id} name="baseRate" type="number" min={500} defaultValue={value.baseRate} required />}</Field>
              <Field label="Capacity">{(id) => <Input id={id} name="capacity" type="number" min={1} max={10} defaultValue={value.capacity} required />}</Field>
              <Field label="Size (m²)">{(id) => <Input id={id} name="sizeSqm" type="number" min={10} defaultValue={value.sizeSqm} required />}</Field>
              <Field label="Bed">{(id) => <Input id={id} name="bedType" defaultValue={value.bedType} required />}</Field>
              <Field label="View" className="sm:col-span-2">{(id) => <Input id={id} name="view" defaultValue={value.view} />}</Field>
              <Field label="Amenities (comma separated)" className="sm:col-span-3">{(id) => <Textarea id={id} name="amenities" defaultValue={value.amenities?.join(", ")} rows={2} />}</Field>
              <Field label="Image URLs (one per line)" className="sm:col-span-3">{(id) => <Textarea id={id} name="images" defaultValue={value.images?.join("\n")} rows={3} />}</Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={value.active} className="accent-[var(--brass)]" /> Active (bookable)</label>
            </div>
            <DialogFooter><Button type="submit" disabled={busy}>Save</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SeasonDialog({ value, onClose, onSaved }: { value: { typeId: number; s?: Season } | null; onClose: () => void; onSaved: () => void }) {
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { name: f.get("name"), startDate: f.get("startDate"), endDate: f.get("endDate"), rate: Number(f.get("rate")), active: f.get("active") === "on" };
    try {
      await api(value?.s ? `/rooms/seasons/${value.s.id}` : `/rooms/types/${value!.typeId}/seasons`, { method: value?.s ? "PATCH" : "POST", body });
      toast.success("Rate period saved");
      onSaved(); onClose();
    } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={!!value} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {value && (
          <form onSubmit={submit}>
            <DialogHeader><DialogTitle>{value.s ? "Edit rate period" : "New seasonal rate"}</DialogTitle></DialogHeader>
            <div className="my-5 grid grid-cols-2 gap-3">
              <Field label="Name" className="col-span-2">{(id) => <Input id={id} name="name" defaultValue={value.s?.name} required />}</Field>
              <Field label="From">{(id) => <Input id={id} name="startDate" type="date" defaultValue={value.s?.startDate} required />}</Field>
              <Field label="To (inclusive)">{(id) => <Input id={id} name="endDate" type="date" defaultValue={value.s?.endDate} required />}</Field>
              <Field label="Nightly rate (₹)">{(id) => <Input id={id} name="rate" type="number" min={500} defaultValue={value.s?.rate} required />}</Field>
              <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" name="active" defaultChecked={value.s?.active ?? true} className="accent-[var(--brass)]" /> Active</label>
            </div>
            <DialogFooter><Button type="submit">Save</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RoomDialog({ value, types, onClose, onSaved }: { value: Partial<Room> | null; types: AdminType[]; onClose: () => void; onSaved: () => void }) {
  const [typeId, setTypeId] = useState("");
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { number: f.get("number"), floor: Number(f.get("floor")), roomTypeId: Number(typeId || value?.roomTypeId), notes: f.get("notes") };
    try {
      await api(value?.id ? `/rooms/${value.id}` : "/rooms", { method: value?.id ? "PATCH" : "POST", body });
      toast.success("Room saved");
      onSaved(); onClose();
    } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={!!value} onOpenChange={(o) => { if (!o) { onClose(); setTypeId(""); } }}>
      <DialogContent className="sm:max-w-md">
        {value && (
          <form onSubmit={submit}>
            <DialogHeader><DialogTitle>{value.id ? `Room ${value.number}` : "Add room"}</DialogTitle></DialogHeader>
            <div className="my-5 grid grid-cols-2 gap-3">
              <Field label="Number">{(id) => <Input id={id} name="number" defaultValue={value.number} required />}</Field>
              <Field label="Floor">{(id) => <Input id={id} name="floor" type="number" min={0} defaultValue={value.floor} required />}</Field>
              <Field label="Room type" className="col-span-2">{() => (
                <Select value={typeId || (value.roomTypeId ? String(value.roomTypeId) : "")} onValueChange={setTypeId}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Choose" /></SelectTrigger>
                  <SelectContent>{types.map((t) => <SelectItem key={t.id} value={String(t.id)}>{t.name}</SelectItem>)}</SelectContent>
                </Select>
              )}</Field>
              <Field label="Notes" className="col-span-2">{(id) => <Input id={id} name="notes" defaultValue={value.notes} />}</Field>
            </div>
            <DialogFooter><Button type="submit">Save room</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

