"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Plus, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { LoadingBlock } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { FilterChips } from "@/components/console/toolbar";
import { api, fetcher } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PRIORITIES } from "@/lib/constants";
import { ago, fmtDateTime, label } from "@/lib/format";

type Ticket = { id: number; code: string; roomId: number | null; roomNumber: string | null; assetName: string; issueType: string; description: string; priority: string; status: string; outOfService: boolean; assignedTo: string | null; technicianName: string | null; reporterName: string | null; resolution: string; reportedAt: string };
const ISSUES = ["ELECTRICAL", "PLUMBING", "HVAC", "FURNITURE", "APPLIANCE", "IT", "OTHER"];

export default function MaintenancePage() {
  const [status, setStatus] = useState("OPEN,ASSIGNED,IN_PROGRESS");
  const { data, mutate } = useSWR<{ items: Ticket[] }>(`/maintenance/tickets${status ? `?status=${status}` : ""}`, fetcher, { refreshInterval: 30_000 });
  const [open, setOpen] = useState<Ticket | null>(null);
  const [reporting, setReporting] = useState(false);
  return (
    <Gate perms={["maintenance.report", "maintenance.manage"]}>
      <PageHeader eyebrow="Engineering" title="Maintenance" description="Report issues, dispatch technicians and return rooms to service." actions={<Button onClick={() => setReporting(true)}><Plus /> Report issue</Button>} />
      <FilterChips value={status} onChange={setStatus} options={[{ value: "OPEN,ASSIGNED,IN_PROGRESS", label: "Active" }, { value: "RESOLVED", label: "Resolved" }, { value: "CLOSED", label: "Closed" }, { value: "", label: "All" }]} />
      <DataTable className="mt-4" rows={data?.items} rowKey={(t) => t.id} onRowClick={setOpen} empty="No tickets" columns={[
        { key: "c", header: "Ticket", cell: (t) => <span className="font-mono text-xs">{t.code}</span> },
        { key: "l", header: "Location", cell: (t) => <div><p className="font-medium">{t.roomNumber ? `Room ${t.roomNumber}` : t.assetName}</p>{t.outOfService && <p className="text-xs text-rose-600">Out of service</p>}</div> },
        { key: "i", header: "Issue", cell: (t) => <div><p>{label(t.issueType)}</p><p className="max-w-64 truncate text-xs text-muted-foreground">{t.description}</p></div> },
        { key: "p", header: "Priority", cell: (t) => <StatusBadge status={t.priority} /> },
        { key: "t", header: "Technician", cell: (t) => t.technicianName ?? <span className="text-muted-foreground">Unassigned</span>, hideOnMobile: true },
        { key: "s", header: "Status", cell: (t) => <StatusBadge status={t.status} /> },
        { key: "r", header: "Reported", cell: (t) => ago(t.reportedAt), hideOnMobile: true },
      ]} />
      <TicketSheet ticket={open} onClose={() => setOpen(null)} onDone={() => void mutate()} />
      <ReportIssue open={reporting} onClose={() => setReporting(false)} onDone={() => void mutate()} />
    </Gate>
  );
}

function TicketSheet({ ticket, onClose, onDone }: { ticket: Ticket | null; onClose: () => void; onDone: () => void }) {
  const { can, user } = useAuth();
  const { data, mutate } = useSWR<{ updates: { id: number; status: string; note: string; actorName: string | null; createdAt: string }[] }>(ticket ? `/maintenance/tickets/${ticket.id}` : null, fetcher);
  const { data: techs } = useSWR<{ items: { id: string; fullName: string; available: boolean }[] }>(ticket && can("maintenance.manage") ? "/maintenance/technicians" : null, fetcher);
  const [tech, setTech] = useState("");
  const [resolution, setResolution] = useState("");
  const call = async (path: string, body: Record<string, unknown>, msg: string) => {
    try { await api(path, { body }); toast.success(msg); void mutate(); onDone(); onClose(); setResolution(""); } catch (err) { toast.error((err as Error).message); }
  };
  const mine = ticket?.assignedTo === user?.id;
  return (
    <Sheet open={!!ticket} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {ticket && (
          <>
            <SheetHeader>
              <SheetTitle className="font-display text-3xl font-normal">{ticket.code}</SheetTitle>
              <SheetDescription>{ticket.roomNumber ? `Room ${ticket.roomNumber}` : ticket.assetName} · {label(ticket.issueType)} · reported by {ticket.reporterName} {ago(ticket.reportedAt)}</SheetDescription>
            </SheetHeader>
            <div className="grid gap-5 px-4 pb-8">
              <div className="flex gap-2"><StatusBadge status={ticket.status} /><StatusBadge status={ticket.priority} />{ticket.outOfService && <StatusBadge status="OUT_OF_SERVICE" />}</div>
              <p className="rounded-xl bg-muted/60 px-3 py-2 text-sm">{ticket.description}</p>
              {ticket.resolution && <p className="rounded-xl bg-patina-soft px-3 py-2 text-sm text-patina">Repair: {ticket.resolution}</p>}
              {can("maintenance.manage") && !["RESOLVED", "CLOSED"].includes(ticket.status) && (
                <div className="grid gap-2 rounded-2xl border p-3">
                  <p className="text-sm font-medium">Dispatch technician</p>
                  <div className="flex gap-2">
                    <Select value={tech} onValueChange={setTech}><SelectTrigger className="w-full"><SelectValue placeholder={ticket.technicianName ?? "Choose"} /></SelectTrigger>
                      <SelectContent>{techs?.items.map((t) => <SelectItem key={t.id} value={t.id} disabled={!t.available}>{t.fullName}{!t.available && " (off duty)"}</SelectItem>)}</SelectContent></Select>
                    <Button variant="outline" disabled={!tech} onClick={() => call(`/maintenance/tickets/${ticket.id}/assign`, { assignedTo: tech }, "Technician assigned")}>Assign</Button>
                  </div>
                </div>
              )}
              {(mine || can("maintenance.manage")) && (
                <div className="grid gap-2 rounded-2xl border p-3">
                  <p className="text-sm font-medium">Progress</p>
                  {["OPEN", "ASSIGNED"].includes(ticket.status) && <Button variant="outline" onClick={() => call(`/maintenance/tickets/${ticket.id}/status`, { status: "IN_PROGRESS", note: "Work started" }, "Work started")}><Wrench /> Start work</Button>}
                  {ticket.status === "IN_PROGRESS" && (
                    <>
                      <Textarea placeholder="Describe the repair (required)" value={resolution} onChange={(e) => setResolution(e.target.value)} />
                      <Button onClick={() => call(`/maintenance/tickets/${ticket.id}/status`, { status: "RESOLVED", resolution }, ticket.outOfService ? "Resolved — room sent to housekeeping" : "Resolved")} disabled={resolution.trim().length < 3}>Mark resolved</Button>
                    </>
                  )}
                  {ticket.status === "RESOLVED" && can("maintenance.manage") && (
                    <div className="flex gap-2">
                      <Button onClick={() => call(`/maintenance/tickets/${ticket.id}/status`, { status: "CLOSED", note: "Verified and closed" }, "Work order closed")}>Verify & close</Button>
                      <Button variant="outline" onClick={() => call(`/maintenance/tickets/${ticket.id}/status`, { status: "IN_PROGRESS", note: "Reopened" }, "Reopened")}>Reopen</Button>
                    </div>
                  )}
                  {ticket.status === "RESOLVED" && !can("maintenance.manage") && <p className="text-xs text-muted-foreground">A supervisor will verify and close this work order.</p>}
                </div>
              )}
              <div>
                <p className="mb-2 text-sm font-medium">Status history</p>
                {!data ? <LoadingBlock rows={2} /> : (
                  <ol className="grid gap-2 border-l pl-4">
                    {data.updates.map((u) => <li key={u.id} className="text-sm"><p><StatusBadge status={u.status} /> {u.note}</p><p className="text-xs text-muted-foreground">{u.actorName} · {fmtDateTime(u.createdAt)}</p></li>)}
                  </ol>
                )}
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function ReportIssue({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { data: rooms } = useSWR<{ items: { id: number; number: string; status: string }[] }>(open ? "/rooms/options/all" : null, fetcher);
  const [v, setV] = useState({ roomId: "", assetName: "", issueType: "ELECTRICAL", priority: "NORMAL", description: "", outOfService: false });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/maintenance/tickets", { body: { ...v, roomId: v.roomId && v.roomId !== "none" ? Number(v.roomId) : null } });
      toast.success(v.outOfService ? "Ticket raised and room taken out of service" : "Ticket raised — technicians notified");
      onDone(); onClose();
      setV({ roomId: "", assetName: "", issueType: "ELECTRICAL", priority: "NORMAL", description: "", outOfService: false });
    } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader><DialogTitle>Report a maintenance issue</DialogTitle></DialogHeader>
          <div className="my-5 grid grid-cols-2 gap-3">
            <Field label="Room">{() => (<Select value={v.roomId} onValueChange={(roomId) => setV({ ...v, roomId })}><SelectTrigger className="w-full"><SelectValue placeholder="Room (or asset)" /></SelectTrigger><SelectContent><SelectItem value="none">Not a room</SelectItem>{rooms?.items.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.number}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Asset (if not a room)">{(i) => <Input id={i} value={v.assetName} onChange={(e) => setV({ ...v, assetName: e.target.value })} placeholder="e.g. Lift 2" />}</Field>
            <Field label="Issue type">{() => (<Select value={v.issueType} onValueChange={(issueType) => setV({ ...v, issueType })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{ISSUES.map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Priority">{() => (<Select value={v.priority} onValueChange={(priority) => setV({ ...v, priority })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{PRIORITIES.map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Description" className="col-span-2">{(i) => <Textarea id={i} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} required minLength={5} />}</Field>
            {v.roomId && v.roomId !== "none" && <label className="col-span-2 flex items-center gap-2 text-sm"><Checkbox checked={v.outOfService} onCheckedChange={(c) => setV({ ...v, outOfService: c === true })} /> Take the room out of service until repaired</label>}
          </div>
          <DialogFooter><Button type="submit">Raise ticket</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
