"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Field, formValues } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { api, fetcher } from "@/lib/api";
import { addDays, fmtDate, hotelToday, label } from "@/lib/format";
import type { User } from "@/lib/types";

type Staff = { id: string; employeeCode: string; department: string; designation: string; status: string; joinedOn: string; user: User; todayShift: { shiftType: string; attendance: string } | null };
type Shift = { id: number; staffId: string; staffName: string; department: string; dutyDate: string; shiftType: string; startTime: string; endTime: string; attendance: string; notes: string };

export default function StaffPage() {
  const today = hotelToday();
  const { data, mutate } = useSWR<{ items: Staff[]; departments: string[]; roles: string[] }>("/staff", fetcher);
  const [from, setFrom] = useState(today);
  const { data: shifts, mutate: mutateShifts } = useSWR<{ items: Shift[] }>(`/staff/shifts?from=${from}&to=${addDays(from, 6)}`, fetcher);
  const [creating, setCreating] = useState(false);
  const [rostering, setRostering] = useState(false);
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));

  const updateStaff = async (s: Staff, patch: Record<string, unknown>) => {
    try { await api(`/staff/${s.id}`, { method: "PATCH", body: patch }); toast.success("Staff record updated"); void mutate(); } catch (err) { toast.error((err as Error).message); }
  };
  const mark = async (sh: Shift, attendance: string) => {
    try { await api(`/staff/shifts/${sh.id}`, { method: "PATCH", body: { attendance } }); void mutateShifts(); void mutate(); } catch (err) { toast.error((err as Error).message); }
  };
  const removeShift = async (sh: Shift) => {
    try { await api(`/staff/shifts/${sh.id}`, { method: "DELETE" }); toast.success("Shift removed"); void mutateShifts(); } catch (err) { toast.error((err as Error).message); }
  };

  return (
    <Gate perms={["staff.manage"]}>
      <PageHeader eyebrow="People" title="Staff & shifts" description="Profiles, departments, duty roster and attendance. Absent or on-leave staff cannot be assigned work." actions={<><Button variant="outline" onClick={() => setRostering(true)}><Plus /> Assign shift</Button><Button onClick={() => setCreating(true)}><Plus /> New staff</Button></>} />
      <Tabs defaultValue="roster">
        <TabsList><TabsTrigger value="roster">Roster</TabsTrigger><TabsTrigger value="people">People</TabsTrigger></TabsList>
        <TabsContent value="roster" className="mt-4">
          <div className="mb-3 flex items-center gap-2 text-sm">
            <Button size="sm" variant="outline" onClick={() => setFrom(addDays(from, -7))}>← Previous week</Button>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-40" />
            <Button size="sm" variant="outline" onClick={() => setFrom(addDays(from, 7))}>Next week →</Button>
          </div>
          <div className="surface overflow-x-auto">
            <table className="w-full min-w-[56rem] text-sm">
              <thead><tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground"><th className="p-3 font-medium">Staff</th>{days.map((d) => <th key={d} className={`p-3 font-medium ${d === today ? "text-brass-deep" : ""}`}>{fmtDate(d, "EEE d")}</th>)}</tr></thead>
              <tbody>
                {data?.items.filter((s) => s.status !== "INACTIVE").map((s) => (
                  <tr key={s.id} className="border-b last:border-0">
                    <td className="p-3"><p className="font-medium">{s.user.fullName}</p><p className="text-xs text-muted-foreground">{label(s.department)}</p></td>
                    {days.map((d) => {
                      const sh = shifts?.items.find((x) => x.staffId === s.id && x.dutyDate === d);
                      return (
                        <td key={d} className="p-2 align-top">
                          {sh ? (
                            <div className="group rounded-xl bg-muted/50 p-2">
                              <p className="text-xs font-medium">{label(sh.shiftType)}</p>
                              <p className="text-[0.7rem] text-muted-foreground">{sh.startTime}–{sh.endTime}</p>
                              <Select value={sh.attendance} onValueChange={(v) => mark(sh, v)}>
                                <SelectTrigger size="sm" className="mt-1 h-6 w-full px-1.5 text-[0.7rem]"><SelectValue /></SelectTrigger>
                                <SelectContent>{["SCHEDULED", "PRESENT", "ABSENT", "LEAVE"].map((a) => <SelectItem key={a} value={a}>{label(a)}</SelectItem>)}</SelectContent>
                              </Select>
                              {d >= today && sh.attendance === "SCHEDULED" && <button onClick={() => removeShift(sh)} className="mt-1 hidden text-[0.65rem] text-muted-foreground hover:text-destructive group-hover:block"><Trash2 className="inline size-3" /> remove</button>}
                            </div>
                          ) : <span className="text-xs text-muted-foreground/50">Off</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsContent>
        <TabsContent value="people" className="mt-4">
          <DataTable rows={data?.items} rowKey={(s) => s.id} columns={[
            { key: "n", header: "Name", cell: (s) => <div><p className="font-medium">{s.user.fullName}</p><p className="text-xs text-muted-foreground">{s.employeeCode} · {s.user.email}</p></div> },
            { key: "d", header: "Department", cell: (s) => <div><p>{label(s.department)}</p><p className="text-xs text-muted-foreground">{s.designation}</p></div> },
            { key: "r", header: "Role", cell: (s) => <span className="text-xs">{label(s.user.role)}</span>, hideOnMobile: true },
            { key: "t", header: "Today", cell: (s) => (s.todayShift ? <span className="text-xs">{label(s.todayShift.shiftType)} · {label(s.todayShift.attendance)}</span> : <span className="text-xs text-muted-foreground">Off</span>), hideOnMobile: true },
            { key: "s", header: "Status", cell: (s) => (
              <Select value={s.status} onValueChange={(status) => updateStaff(s, { status })}>
                <SelectTrigger size="sm" className="w-32"><SelectValue /></SelectTrigger>
                <SelectContent>{["ACTIVE", "ON_LEAVE", "INACTIVE"].map((x) => <SelectItem key={x} value={x}>{label(x)}</SelectItem>)}</SelectContent>
              </Select>
            ) },
            { key: "j", header: "Joined", cell: (s) => fmtDate(s.joinedOn), hideOnMobile: true },
          ]} />
        </TabsContent>
      </Tabs>
      <NewStaff open={creating} meta={data} onClose={() => setCreating(false)} onDone={() => void mutate()} />
      <AssignShift open={rostering} staff={data?.items ?? []} onClose={() => setRostering(false)} onDone={() => { void mutateShifts(); void mutate(); }} />
    </Gate>
  );
}

function NewStaff({ open, meta, onClose, onDone }: { open: boolean; meta?: { departments: string[]; roles: string[] }; onClose: () => void; onDone: () => void }) {
  const [role, setRole] = useState("RECEPTIONIST");
  const [dept, setDept] = useState("FRONT_OFFICE");
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = formValues(e.currentTarget);
    try { await api("/staff", { body: { ...v, role, department: dept } }); toast.success("Staff member created"); onDone(); onClose(); } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit}>
          <DialogHeader><DialogTitle>New staff member</DialogTitle></DialogHeader>
          <div className="my-5 grid gap-3 sm:grid-cols-2">
            <Field label="Full name" className="sm:col-span-2">{(i) => <Input id={i} name="fullName" required />}</Field>
            <Field label="Email">{(i) => <Input id={i} name="email" type="email" required />}</Field>
            <Field label="Mobile">{(i) => <Input id={i} name="mobile" required />}</Field>
            <Field label="Role">{() => (<Select value={role} onValueChange={setRole}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{meta?.roles.map((r) => <SelectItem key={r} value={r}>{label(r)}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Department">{() => (<Select value={dept} onValueChange={setDept}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{meta?.departments.map((r) => <SelectItem key={r} value={r}>{label(r)}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Designation">{(i) => <Input id={i} name="designation" required />}</Field>
            <Field label="Initial password">{(i) => <Input id={i} name="password" type="password" minLength={8} required />}</Field>
          </div>
          <DialogFooter><Button type="submit">Create</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AssignShift({ open, staff, onClose, onDone }: { open: boolean; staff: Staff[]; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ staffId: "", dutyDate: hotelToday(), shiftType: "MORNING", notes: "" });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("/staff/shifts", { body: v }); toast.success("Shift assigned"); onDone(); onClose(); } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader><DialogTitle>Assign a shift</DialogTitle></DialogHeader>
          <div className="my-5 grid grid-cols-2 gap-3">
            <Field label="Staff" className="col-span-2">{() => (<Select value={v.staffId} onValueChange={(staffId) => setV({ ...v, staffId })}><SelectTrigger className="w-full"><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{staff.filter((s) => s.status !== "INACTIVE").map((s) => <SelectItem key={s.id} value={s.id}>{s.user.fullName} · {label(s.department)}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Date">{(i) => <Input id={i} type="date" min={hotelToday()} value={v.dutyDate} onChange={(e) => setV({ ...v, dutyDate: e.target.value })} />}</Field>
            <Field label="Shift">{() => (<Select value={v.shiftType} onValueChange={(shiftType) => setV({ ...v, shiftType })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="MORNING">Morning 06–14</SelectItem><SelectItem value="EVENING">Evening 14–22</SelectItem><SelectItem value="NIGHT">Night 22–06</SelectItem></SelectContent></Select>)}</Field>
            <Field label="Notes" className="col-span-2">{(i) => <Input id={i} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />}</Field>
          </div>
          <DialogFooter><Button type="submit" disabled={!v.staffId}>Assign</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

