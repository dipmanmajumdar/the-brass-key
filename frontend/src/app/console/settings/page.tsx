"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { DatabaseBackup, Download, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { LoadingBlock, Spinner } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { api, download, fetcher } from "@/lib/api";
import { fmtDateTime, label } from "@/lib/format";

type Setting = { key: string; value: string | number | boolean; description: string; updatedAt: string | null };
type Backup = { id: number; scope: string; trigger: string; status: string; storageTarget: string; tableCounts: Record<string, number> | null; sizeBytes: number | null; error: string | null; retentionDays: number; createdAt: string; completedAt: string | null; by: string | null };

const GROUPS: { title: string; keys: string[] }[] = [
  { title: "Hotel", keys: ["hotel_name", "hotel_address", "hotel_phone", "hotel_email", "gstin", "currency"] },
  { title: "Stay policy", keys: ["check_in_time", "check_out_time", "late_checkout_after_hour", "deposit_percent", "require_deposit_at_checkin", "free_cancellation_hours", "late_cancellation_nights", "non_refundable_discount_percent", "max_stay_nights", "booking_window_days"] },
  { title: "Security", keys: ["require_email_verification", "max_failed_logins"] },
  { title: "Backup", keys: ["backup_schedule", "backup_retention_days"] },
];

export default function SettingsPage() {
  const { data, mutate } = useSWR<{ items: Setting[] }>("/system/settings", fetcher);
  const { data: backups, mutate: mutateBackups } = useSWR<{ items: Backup[]; schedule: string; retentionDays: number }>("/system/backups", fetcher);
  const [scope, setScope] = useState("FULL");
  const [running, setRunning] = useState(false);
  const run = async () => {
    setRunning(true);
    try { const b = await api<Backup>("/system/backups", { body: { scope } }); toast.success(`Backup #${b.id} completed and verified (${((b.sizeBytes ?? 0) / 1024).toFixed(0)} KB)`); void mutateBackups(); } catch (err) { toast.error((err as Error).message); void mutateBackups(); } finally { setRunning(false); }
  };
  return (
    <Gate perms={["system.manage"]}>
      <PageHeader eyebrow="System" title="Settings & backup" description="Configurable hotel parameters used throughout booking, billing and security, plus verified data backups." />
      <Tabs defaultValue="settings">
        <TabsList><TabsTrigger value="settings">Configuration</TabsTrigger><TabsTrigger value="backups">Backups</TabsTrigger></TabsList>
        <TabsContent value="settings" className="mt-4">
          {!data ? <LoadingBlock rows={8} /> : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {GROUPS.map((g) => (
                <section key={g.title} className="surface p-5">
                  <h2 className="mb-3 font-display text-2xl text-ink">{g.title}</h2>
                  <div className="divide-y">
                    {g.keys.map((k) => data.items.find((s) => s.key === k)).filter(Boolean).map((s) => <SettingRow key={s!.key} s={s!} onSaved={() => void mutate()} />)}
                  </div>
                </section>
              ))}
            </div>
          )}
        </TabsContent>
        <TabsContent value="backups" className="mt-4">
          <div className="surface mb-4 flex flex-wrap items-center gap-3 p-4">
            <DatabaseBackup className="size-5 text-brass-deep" />
            <p className="text-sm">Automatic {backups ? label(backups.schedule).toLowerCase() : ""} backups, kept for {backups?.retentionDays} days. Password hashes are never included.</p>
            <div className="ml-auto flex gap-2">
              <Select value={scope} onValueChange={setScope}><SelectTrigger className="w-44"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="FULL">Full</SelectItem><SelectItem value="OPERATIONAL">Operational data</SelectItem><SelectItem value="CONFIGURATION">Configuration</SelectItem></SelectContent></Select>
              <Button onClick={run} disabled={running}>{running ? <Spinner /> : <DatabaseBackup />} Run backup now</Button>
            </div>
          </div>
          <DataTable rows={backups?.items} rowKey={(b) => b.id} empty="No backups yet" columns={[
            { key: "i", header: "#", cell: (b) => b.id },
            { key: "s", header: "Scope", cell: (b) => <div><p>{label(b.scope)}</p><p className="text-xs text-muted-foreground">{label(b.trigger)} · {b.by ?? "Scheduler"}</p></div> },
            { key: "st", header: "Status", cell: (b) => <div><StatusBadge status={b.status} />{b.error && <p className="mt-1 max-w-64 text-xs text-destructive">{b.error}</p>}</div> },
            { key: "z", header: "Size", cell: (b) => (b.sizeBytes ? `${(b.sizeBytes / 1024).toFixed(0)} KB` : "—") },
            { key: "t", header: "Tables / rows", cell: (b) => (b.tableCounts ? `${Object.keys(b.tableCounts).length} / ${Object.values(b.tableCounts).reduce((a, n) => a + n, 0)}` : "—"), hideOnMobile: true },
            { key: "w", header: "Completed", cell: (b) => fmtDateTime(b.completedAt ?? b.createdAt), hideOnMobile: true },
            { key: "d", header: "", cell: (b) => b.status === "COMPLETED" && <Button size="sm" variant="outline" onClick={() => download(`/system/backups/${b.id}/download`, `brass-key-backup-${b.id}.json`).catch((e) => toast.error((e as Error).message))}><Download /> JSON</Button> },
          ]} />
        </TabsContent>
      </Tabs>
    </Gate>
  );
}

function SettingRow({ s, onSaved }: { s: Setting; onSaved: () => void }) {
  const [value, setValue] = useState(String(s.value));
  const dirty = value !== String(s.value);
  const save = async (v: string | number | boolean) => {
    try { await api(`/system/settings/${s.key}`, { method: "PUT", body: { value: v } }); toast.success(`${label(s.key)} updated`); onSaved(); } catch (err) { toast.error((err as Error).message); setValue(String(s.value)); }
  };
  return (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{label(s.key)}</p>
        <p className="text-xs text-muted-foreground">{s.description}</p>
      </div>
      {typeof s.value === "boolean" ? (
        <Switch checked={s.value} onCheckedChange={(v) => save(v)} />
      ) : s.key === "backup_schedule" ? (
        <Select value={String(s.value)} onValueChange={(v) => save(v)}><SelectTrigger className="w-32"><SelectValue /></SelectTrigger><SelectContent>{["OFF", "DAILY", "WEEKLY"].map((o) => <SelectItem key={o} value={o}>{label(o)}</SelectItem>)}</SelectContent></Select>
      ) : (
        <div className="flex gap-1.5">
          <Input value={value} onChange={(e) => setValue(e.target.value)} type={typeof s.value === "number" ? "number" : "text"} className={typeof s.value === "number" ? "w-24" : "w-56"} />
          {dirty && <Button size="icon" onClick={() => save(typeof s.value === "number" ? Number(value) : value)} aria-label="Save"><Save /></Button>}
        </div>
      )}
    </div>
  );
}
