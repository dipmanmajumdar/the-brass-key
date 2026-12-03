"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { CheckCircle2, ClipboardCheck, Play, Plus, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, LoadingBlock } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { api, fetcher } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PRIORITIES } from "@/lib/constants";
import { ago, fmtTime, label } from "@/lib/format";
import { cn } from "@/lib/utils";

type Task = { id: number; roomId: number; roomNumber: string; roomStatus: string; floor: number; taskType: string; priority: string; status: string; assignedTo: string | null; assigneeName: string | null; dueAt: string | null; notes: string; inspectionResult: string | null; createdAt: string };
type Person = { id: string; fullName: string; available: boolean; attendance: string | null; shiftType: string | null };
const COLUMNS = [
  { key: "PENDING", title: "To do" },
  { key: "IN_PROGRESS", title: "In progress" },
  { key: "DONE", title: "Awaiting inspection" },
  { key: "INSPECTED", title: "Inspected" },
];
const TASK_TYPES = ["CLEANING", "LINEN_CHANGE", "INSPECTION", "TURN_DOWN", "SPECIAL_PREPARATION", "DEEP_CLEAN"];

export default function HousekeepingPage() {
  const { can, user } = useAuth();
  const manager = can("housekeeping.manage");
  const [mine, setMine] = useState(!manager);
  const { data, mutate } = useSWR<{ items: Task[] }>(`/housekeeping/tasks?status=PENDING,IN_PROGRESS,DONE,INSPECTED${mine ? "&mine=1" : ""}`, fetcher, { refreshInterval: 30_000 });
  const { data: staff } = useSWR<{ items: Person[] }>("/housekeeping/staff", fetcher);
  const [creating, setCreating] = useState(false);

  const act = async (t: Task, action: string, body: Record<string, unknown> = {}) => {
    try {
      await api(`/housekeeping/tasks/${t.id}/${action}`, { body });
      toast.success(`Room ${t.roomNumber}: ${action === "inspect" ? (body.result === "PASS" ? "inspection passed" : "sent back for re-clean") : action === "start" ? "task started" : action === "complete" ? "marked done" : "task cancelled"}`);
      void mutate();
    } catch (err) { toast.error((err as Error).message); }
  };
  const assign = async (t: Task, assignedTo: string) => {
    try { await api(`/housekeeping/tasks/${t.id}`, { method: "PATCH", body: { assignedTo } }); toast.success("Assigned"); void mutate(); } catch (err) { toast.error((err as Error).message); }
  };
  const tasks = data?.items ?? [];
  const recentInspected = tasks.filter((t) => t.status === "INSPECTED").slice(0, 8);

  return (
    <Gate perms={["housekeeping.manage", "housekeeping.work"]}>
      <PageHeader eyebrow="Housekeeping" title={manager ? "Housekeeping board" : "My tasks"} description="Cleaning, linen, turn-down and inspections. Completing an inspection marks the room ready to sell."
        actions={<>
          {manager && <Button variant="outline" size="sm" onClick={() => setMine((m) => !m)}>{mine ? "Show all tasks" : "Only my tasks"}</Button>}
          {manager && <Button onClick={() => setCreating(true)}><Plus /> New task</Button>}
        </>} />
      {manager && staff && (
        <div className="mb-5 flex flex-wrap gap-2">
          {staff.items.map((s) => (
            <span key={s.id} className={cn("rounded-full border px-3 py-1 text-xs", s.available ? "bg-patina-soft text-patina" : "bg-muted text-muted-foreground line-through")}>
              {s.fullName} · {s.shiftType ? label(s.shiftType) : "no shift"}{!s.available && " · unavailable"}
            </span>
          ))}
        </div>
      )}
      {!data ? <LoadingBlock rows={6} /> : !tasks.length ? <EmptyState icon={ClipboardCheck} title="No housekeeping tasks">{mine ? "Nothing assigned to you right now." : "All rooms are in order."}</EmptyState> : (
        <div className="grid gap-4 lg:grid-cols-4">
          {COLUMNS.map((col) => {
            const list = col.key === "INSPECTED" ? recentInspected : tasks.filter((t) => t.status === col.key);
            return (
              <section key={col.key} className="rounded-3xl bg-muted/40 p-3">
                <p className="mb-3 flex items-center justify-between px-1 text-sm font-medium">{col.title}<span className="rounded-full bg-card px-2 text-xs">{list.length}</span></p>
                <div className="grid gap-2.5">
                  {list.map((t) => (
                    <article key={t.id} className="surface p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-display text-2xl leading-none text-ink">{t.roomNumber}</p>
                          <p className="mt-1 text-xs text-muted-foreground">{label(t.taskType)} · <StatusBadge status={t.roomStatus} className="text-[0.65rem]" /></p>
                        </div>
                        <StatusBadge status={t.priority} />
                      </div>
                      {t.notes && <p className="mt-2 line-clamp-2 text-xs whitespace-pre-line text-muted-foreground">{t.notes}</p>}
                      <p className="mt-2 text-[0.7rem] text-muted-foreground">{t.assigneeName ?? "Unassigned"}{t.dueAt && ` · due ${fmtTime(t.dueAt)}`} · {ago(t.createdAt)}</p>
                      {manager && ["PENDING", "IN_PROGRESS"].includes(t.status) && (
                        <Select value={t.assignedTo ?? ""} onValueChange={(v) => assign(t, v)}>
                          <SelectTrigger size="sm" className="mt-2 w-full"><SelectValue placeholder="Assign to…" /></SelectTrigger>
                          <SelectContent>{staff?.items.map((s) => <SelectItem key={s.id} value={s.id} disabled={!s.available}>{s.fullName}{!s.available && " (unavailable)"}</SelectItem>)}</SelectContent>
                        </Select>
                      )}
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {t.status === "PENDING" && (t.assignedTo === user?.id || manager) && <Button size="xs" onClick={() => act(t, "start")}><Play /> Start</Button>}
                        {t.status === "IN_PROGRESS" && (t.assignedTo === user?.id || manager) && <Button size="xs" onClick={() => act(t, "complete")}><CheckCircle2 /> Done</Button>}
                        {t.status === "DONE" && manager && (
                          <>
                            <Button size="xs" onClick={() => act(t, "inspect", { result: "PASS" })}><CheckCircle2 /> Pass</Button>
                            <Button size="xs" variant="outline" onClick={() => { const notes = prompt("What needs re-doing?"); if (notes) void act(t, "inspect", { result: "FAIL", notes }); }}><XCircle /> Fail</Button>
                          </>
                        )}
                        {manager && ["PENDING", "IN_PROGRESS"].includes(t.status) && <Button size="xs" variant="ghost" onClick={() => act(t, "cancel")}>Cancel</Button>}
                        {t.inspectionResult && <StatusBadge status={t.inspectionResult} />}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
      <NewTask open={creating} staff={staff?.items ?? []} onClose={() => setCreating(false)} onDone={() => void mutate()} />
    </Gate>
  );
}

function NewTask({ open, staff, onClose, onDone }: { open: boolean; staff: Person[]; onClose: () => void; onDone: () => void }) {
  const { data: rooms } = useSWR<{ items: { id: number; number: string; status: string }[] }>(open ? "/rooms/options/all" : null, fetcher);
  const [v, setV] = useState({ roomId: "", taskType: "CLEANING", priority: "NORMAL", assignedTo: "", dueAt: "", notes: "" });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/housekeeping/tasks", { body: { roomId: Number(v.roomId), taskType: v.taskType, priority: v.priority, assignedTo: v.assignedTo || null, dueAt: v.dueAt ? new Date(v.dueAt).toISOString() : null, notes: v.notes } });
      toast.success("Task created");
      onDone(); onClose();
    } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader><DialogTitle>New housekeeping task</DialogTitle></DialogHeader>
          <div className="my-5 grid grid-cols-2 gap-3">
            <Field label="Room">{() => (<Select value={v.roomId} onValueChange={(roomId) => setV({ ...v, roomId })}><SelectTrigger className="w-full"><SelectValue placeholder="Room" /></SelectTrigger><SelectContent>{rooms?.items.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.number} · {label(r.status)}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Task">{() => (<Select value={v.taskType} onValueChange={(taskType) => setV({ ...v, taskType })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{TASK_TYPES.map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Priority">{() => (<Select value={v.priority} onValueChange={(priority) => setV({ ...v, priority })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{PRIORITIES.map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Assign to">{() => (<Select value={v.assignedTo} onValueChange={(assignedTo) => setV({ ...v, assignedTo })}><SelectTrigger className="w-full"><SelectValue placeholder="Later" /></SelectTrigger><SelectContent>{staff.map((s) => <SelectItem key={s.id} value={s.id} disabled={!s.available}>{s.fullName}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Due" className="col-span-2">{(i) => <Input id={i} type="datetime-local" value={v.dueAt} onChange={(e) => setV({ ...v, dueAt: e.target.value })} />}</Field>
            <Field label="Notes" className="col-span-2">{(i) => <Input id={i} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />}</Field>
          </div>
          <DialogFooter><Button type="submit" disabled={!v.roomId}>Create task</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
