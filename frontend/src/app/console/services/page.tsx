"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { FilterChips } from "@/components/console/toolbar";
import { api, fetcher } from "@/lib/api";
import { SERVICE_TYPES } from "@/lib/constants";
import { ago, fmtDateTime, inr, label } from "@/lib/format";

type SR = { id: number; code: string; label: string; requestType: string; department: string; description: string; priority: string; status: string; roomNumber: string; guestName: string; assigneeName: string | null; preferredTime: string | null; charge: number; createdAt: string };
type Person = { id: string; fullName: string; available: boolean };

export default function ServicesPage() {
  const [status, setStatus] = useState("OPEN,ASSIGNED,IN_PROGRESS");
  const [dept, setDept] = useState("");
  const { data, mutate } = useSWR<{ items: SR[] }>(`/services?status=${status}${dept ? `&department=${dept}` : ""}`, fetcher, { refreshInterval: 30_000 });
  const [active, setActive] = useState<SR | null>(null);
  const [creating, setCreating] = useState(false);
  return (
    <Gate perms={["services.manage"]}>
      <PageHeader eyebrow="Guest services" title="Guest requests" description="Requests from in-house guests, routed to the right department and tracked to completion." actions={<Button onClick={() => setCreating(true)}><Plus /> Log request</Button>} />
      <div className="mb-4 flex flex-wrap gap-3">
        <FilterChips value={status} onChange={setStatus} options={[{ value: "OPEN,ASSIGNED,IN_PROGRESS", label: "Open" }, { value: "COMPLETED", label: "Completed" }, { value: "CANCELLED", label: "Cancelled" }]} />
        <FilterChips value={dept} onChange={setDept} options={[{ value: "", label: "All departments" }, ...["HOUSEKEEPING", "FRONT_DESK", "RESTAURANT", "MAINTENANCE"].map((d) => ({ value: d, label: label(d) }))]} />
      </div>
      <DataTable rows={data?.items} rowKey={(s) => s.id} onRowClick={setActive} empty="No requests" columns={[
        { key: "r", header: "Room", cell: (s) => <span className="font-display text-xl">{s.roomNumber}</span> },
        { key: "t", header: "Request", cell: (s) => <div><p className="font-medium">{s.label}</p><p className="max-w-64 truncate text-xs text-muted-foreground">{s.description || "—"}</p></div> },
        { key: "g", header: "Guest", cell: (s) => s.guestName, hideOnMobile: true },
        { key: "d", header: "Department", cell: (s) => label(s.department), hideOnMobile: true },
        { key: "p", header: "Priority", cell: (s) => <StatusBadge status={s.priority} /> },
        { key: "a", header: "Assigned", cell: (s) => s.assigneeName ?? <span className="text-muted-foreground">—</span>, hideOnMobile: true },
        { key: "s", header: "Status", cell: (s) => <StatusBadge status={s.status} /> },
        { key: "w", header: "Raised", cell: (s) => ago(s.createdAt), hideOnMobile: true },
      ]} />
      <RequestDialog sr={active} onClose={() => setActive(null)} onDone={() => void mutate()} />
      <CreateRequest open={creating} onClose={() => setCreating(false)} onDone={() => void mutate()} />
    </Gate>
  );
}

function RequestDialog({ sr, onClose, onDone }: { sr: SR | null; onClose: () => void; onDone: () => void }) {
  const { data: people } = useSWR<{ items: Person[] }>(sr ? `/services/staff/${sr.department}` : null, fetcher);
  const [assignee, setAssignee] = useState("");
  const [charge, setCharge] = useState("");
  const [note, setNote] = useState("");
  const update = async (body: Record<string, unknown>) => {
    try {
      await api(`/services/${sr!.id}`, { method: "PATCH", body });
      toast.success("Request updated");
      onDone(); onClose(); setAssignee(""); setCharge(""); setNote("");
    } catch (err) { toast.error((err as Error).message); }
  };
  const closed = sr && ["COMPLETED", "CANCELLED"].includes(sr.status);
  return (
    <Dialog open={!!sr} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {sr && (
          <>
            <DialogHeader>
              <DialogTitle>{sr.label} · room {sr.roomNumber}</DialogTitle>
              <DialogDescription>{sr.code} · {sr.guestName} · {fmtDateTime(sr.createdAt)}{sr.preferredTime ? ` · wanted ${fmtDateTime(sr.preferredTime)}` : ""}</DialogDescription>
            </DialogHeader>
            {sr.description && <p className="rounded-xl bg-muted/60 px-3 py-2 text-sm">{sr.description}</p>}
            {closed ? <p className="text-sm">This request is {sr.status.toLowerCase()}.{sr.charge > 0 && ` ${inr(sr.charge)} was posted to the room.`}</p> : (
              <div className="grid gap-3">
                <Field label={`Assign (${label(sr.department)})`}>{() => (
                  <div className="flex gap-2">
                    <Select value={assignee} onValueChange={setAssignee}><SelectTrigger className="w-full"><SelectValue placeholder={sr.assigneeName ?? "Choose staff"} /></SelectTrigger>
                      <SelectContent>{people?.items.map((p) => <SelectItem key={p.id} value={p.id} disabled={!p.available}>{p.fullName}{!p.available && " (unavailable)"}</SelectItem>)}</SelectContent></Select>
                    <Button variant="outline" disabled={!assignee} onClick={() => update({ assignedTo: assignee })}>Assign</Button>
                  </div>
                )}</Field>
                <div className="flex flex-wrap gap-2">
                  {sr.status !== "IN_PROGRESS" && <Button variant="outline" size="sm" onClick={() => update({ status: "IN_PROGRESS" })}>Mark in progress</Button>}
                  <Button variant="ghost" size="sm" onClick={() => update({ status: "CANCELLED", resolutionNote: "Cancelled" })}>Cancel request</Button>
                </div>
                <div className="grid gap-2 rounded-xl border p-3">
                  <p className="text-sm font-medium">Complete</p>
                  <div className="grid grid-cols-2 gap-2">
                    <Input type="number" min={0} placeholder="Charge ₹ (optional)" value={charge} onChange={(e) => setCharge(e.target.value)} />
                    <Input placeholder="Note" value={note} onChange={(e) => setNote(e.target.value)} />
                  </div>
                  <p className="text-xs text-muted-foreground">A charge is posted to the guest’s room bill.</p>
                  <DialogFooter><Button onClick={() => update({ status: "COMPLETED", charge: Number(charge || 0), resolutionNote: note })}>Mark completed</Button></DialogFooter>
                </div>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CreateRequest({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { data: stays } = useSWR<{ items: { id: string; roomNumber: string; guestName: string }[] }>(open ? "/frontdesk/stays" : null, fetcher);
  const [v, setV] = useState({ stayId: "", requestType: "EXTRA_TOWELS", description: "", priority: "NORMAL" });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("/services", { body: v }); toast.success("Request logged and routed"); onDone(); onClose(); } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader><DialogTitle>Log a guest request</DialogTitle></DialogHeader>
          <div className="my-5 grid gap-3">
            <Field label="In-house guest">{() => (<Select value={v.stayId} onValueChange={(stayId) => setV({ ...v, stayId })}><SelectTrigger className="w-full"><SelectValue placeholder="Choose room" /></SelectTrigger><SelectContent>{stays?.items.map((s) => <SelectItem key={s.id} value={s.id}>Room {s.roomNumber} · {s.guestName}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Request">{() => (<Select value={v.requestType} onValueChange={(requestType) => setV({ ...v, requestType })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{SERVICE_TYPES.map((t) => <SelectItem key={t.v} value={t.v}>{t.l}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Details">{(i) => <Input id={i} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />}</Field>
            <Field label="Priority">{() => (<Select value={v.priority} onValueChange={(priority) => setV({ ...v, priority })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{["LOW", "NORMAL", "HIGH", "URGENT"].map((p) => <SelectItem key={p} value={p}>{label(p)}</SelectItem>)}</SelectContent></Select>)}</Field>
          </div>
          <DialogFooter><Button type="submit" disabled={!v.stayId}>Log request</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
