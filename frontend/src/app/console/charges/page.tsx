"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { api, fetcher } from "@/lib/api";
import { fmtDate, hotelToday, inr, label } from "@/lib/format";

type Rule = { id: number; code: string; name: string; chargeType: string; calc: string; value: number; appliesTo: string; minBase: number | null; maxBase: number | null; validFrom: string; validTo: string | null; active: boolean };

export default function ChargesPage() {
  const { data, mutate } = useSWR<{ items: Rule[] }>("/charges", fetcher);
  const [editing, setEditing] = useState<Partial<Rule> | null>(null);
  const toggle = async (r: Rule) => {
    try { await api(`/charges/${r.id}`, { method: "PATCH", body: { active: !r.active } }); toast.success("Rule updated"); void mutate(); } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Gate perms={["charges.manage"]}>
      <PageHeader eyebrow="Finance" title="Taxes & charges" description="GST slabs, service charges and fees used by reservations, restaurant orders, services and invoices. Changes apply to new calculations immediately." actions={<Button onClick={() => setEditing({ chargeType: "TAX", calc: "PERCENT", appliesTo: "ROOM", validFrom: hotelToday(), active: true })}><Plus /> New rule</Button>} />
      <DataTable rows={data?.items} rowKey={(r) => r.id} columns={[
        { key: "c", header: "Rule", cell: (r) => <div><p className="font-medium">{r.name}</p><p className="font-mono text-xs text-muted-foreground">{r.code}</p></div> },
        { key: "t", header: "Type", cell: (r) => label(r.chargeType) },
        { key: "v", header: "Rate", cell: (r) => (r.calc === "PERCENT" ? `${r.value}%` : inr(r.value)) },
        { key: "a", header: "Applies to", cell: (r) => <span>{label(r.appliesTo)}{(r.minBase != null || r.maxBase != null) && <span className="block text-xs text-muted-foreground">tariff {r.minBase != null ? `> ${inr(r.minBase - 0.01)}` : ""}{r.maxBase != null ? `≤ ${inr(r.maxBase - 0.01)}` : ""}</span>}</span> },
        { key: "p", header: "Validity", cell: (r) => <span className="text-xs">{fmtDate(r.validFrom)} → {r.validTo ? fmtDate(r.validTo) : "open"}</span>, hideOnMobile: true },
        { key: "s", header: "Active", cell: (r) => <Switch checked={r.active} onCheckedChange={() => toggle(r)} /> },
        { key: "e", header: "", cell: (r) => <Button size="sm" variant="ghost" onClick={() => setEditing(r)}><Pencil /></Button> },
      ]} />
      <RuleDialog rule={editing} onClose={() => setEditing(null)} onDone={() => void mutate()} />
    </Gate>
  );
}

function RuleDialog({ rule, onClose, onDone }: { rule: Partial<Rule> | null; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<Partial<Rule>>({});
  const cur = { ...rule, ...v };
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const num = (k: string) => (f.get(k) ? Number(f.get(k)) : null);
    const body = { code: f.get("code"), name: f.get("name"), chargeType: cur.chargeType, calc: cur.calc, appliesTo: cur.appliesTo, value: Number(f.get("value")), minBase: num("minBase"), maxBase: num("maxBase"), validFrom: f.get("validFrom"), validTo: f.get("validTo") || null, active: f.get("active") === "on" };
    try { await api(rule?.id ? `/charges/${rule.id}` : "/charges", { method: rule?.id ? "PATCH" : "POST", body }); toast.success("Charge rule saved"); onDone(); onClose(); setV({}); } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={!!rule} onOpenChange={(o) => { if (!o) { onClose(); setV({}); } }}>
      <DialogContent className="sm:max-w-lg">
        {rule && (
          <form onSubmit={submit}>
            <DialogHeader><DialogTitle>{rule.id ? `Edit ${rule.name}` : "New tax or charge"}</DialogTitle><DialogDescription>Rules with the same code cannot overlap in time.</DialogDescription></DialogHeader>
            <div className="my-5 grid grid-cols-2 gap-3">
              <Field label="Code">{(i) => <Input id={i} name="code" defaultValue={rule.code} required className="uppercase" />}</Field>
              <Field label="Name">{(i) => <Input id={i} name="name" defaultValue={rule.name} required />}</Field>
              <Field label="Type">{() => (<Select value={cur.chargeType} onValueChange={(chargeType) => setV({ ...v, chargeType })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{["TAX", "SERVICE_CHARGE", "CONVENIENCE_FEE", "EXTRA_PERSON", "EARLY_CHECKIN", "LATE_CHECKOUT"].map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}</SelectContent></Select>)}</Field>
              <Field label="Applies to">{() => (<Select value={cur.appliesTo} onValueChange={(appliesTo) => setV({ ...v, appliesTo })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{["ROOM", "FOOD", "SERVICE", "ALL"].map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}</SelectContent></Select>)}</Field>
              <Field label="Calculation">{() => (<Select value={cur.calc} onValueChange={(calc) => setV({ ...v, calc })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="PERCENT">Percentage</SelectItem><SelectItem value="FIXED">Fixed amount</SelectItem></SelectContent></Select>)}</Field>
              <Field label={cur.calc === "PERCENT" ? "Rate (%)" : "Amount (₹)"}>{(i) => <Input id={i} name="value" type="number" step="0.01" min={0.01} defaultValue={rule.value} required />}</Field>
              <Field label="Slab: tariff at least (₹)" hint="Optional, room taxes">{(i) => <Input id={i} name="minBase" type="number" step="0.01" defaultValue={rule.minBase ?? ""} />}</Field>
              <Field label="Slab: tariff below (₹)">{(i) => <Input id={i} name="maxBase" type="number" step="0.01" defaultValue={rule.maxBase ?? ""} />}</Field>
              <Field label="Valid from">{(i) => <Input id={i} name="validFrom" type="date" defaultValue={rule.validFrom} required />}</Field>
              <Field label="Valid to" hint="Blank = open-ended">{(i) => <Input id={i} name="validTo" type="date" defaultValue={rule.validTo ?? ""} />}</Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={rule.active} className="accent-[var(--brass)]" /> Active</label>
            </div>
            <DialogFooter><Button type="submit">Save rule</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
