"use client";

import { Fragment, useState } from "react";
import useSWR from "swr";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { LoadingBlock } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { SearchInput } from "@/components/console/toolbar";
import { fetcher } from "@/lib/api";
import { fmtDateTime, label } from "@/lib/format";

type Log = { id: number; actorName: string | null; actorRole: string | null; action: string; entityType: string; entityId: string | null; oldValue: unknown; newValue: unknown; source: string; result: string; createdAt: string };

export default function AuditPage() {
  const [q, setQ] = useState("");
  const [action, setAction] = useState("");
  const [entity, setEntity] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<number | null>(null);
  const params = new URLSearchParams({ page: String(page), pageSize: "40", ...(q ? { q } : {}), ...(action ? { action } : {}), ...(entity !== "all" ? { entityType: entity } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const { data } = useSWR<{ items: Log[]; total: number; entityTypes: string[] }>(`/audit?${params}`, fetcher, { keepPreviousData: true });
  return (
    <Gate perms={["audit.view"]}>
      <PageHeader eyebrow="Accountability" title="Audit log" description={<span className="flex items-center gap-1.5"><ShieldCheck className="size-4 text-patina" /> Append-only: the database rejects any attempt to modify or delete audit records.</span>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Actor or record ID" className="w-60" />
        <Input value={action} onChange={(e) => { setAction(e.target.value.toUpperCase()); setPage(1); }} placeholder="Action (e.g. CHECK_OUT)" className="h-9 w-48 rounded-full" />
        <Select value={entity} onValueChange={(v) => { setEntity(v); setPage(1); }}>
          <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All entities</SelectItem>{data?.entityTypes.map((e) => <SelectItem key={e} value={e}>{label(e)}</SelectItem>)}</SelectContent>
        </Select>
        <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-38" aria-label="From" />
        <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-38" aria-label="To" />
      </div>
      {!data ? <LoadingBlock rows={8} /> : (
        <div className="surface overflow-x-auto">
          <table className="w-full min-w-[48rem] text-sm">
            <thead><tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground"><th className="p-3 font-medium">When</th><th className="p-3 font-medium">Actor</th><th className="p-3 font-medium">Action</th><th className="p-3 font-medium">Target</th><th className="p-3 font-medium">Result</th></tr></thead>
            <tbody>
              {data.items.map((l) => (
                <Fragment key={l.id}>
                  <tr className="cursor-pointer border-b hover:bg-muted/30" onClick={() => setExpanded(expanded === l.id ? null : l.id)}>
                    <td className="p-3 text-xs whitespace-nowrap">{fmtDateTime(l.createdAt)}</td>
                    <td className="p-3"><p>{l.actorName ?? "Anonymous"}</p><p className="text-xs text-muted-foreground">{l.actorRole ? label(l.actorRole) : l.source}</p></td>
                    <td className="p-3 font-mono text-xs">{l.action}</td>
                    <td className="p-3 text-xs">{label(l.entityType)} {l.entityId && <span className="font-mono text-muted-foreground">{l.entityId.slice(0, 13)}</span>}</td>
                    <td className="p-3"><StatusBadge status={l.result} /></td>
                  </tr>
                  {expanded === l.id && (
                    <tr className="border-b bg-muted/20"><td colSpan={5} className="p-3">
                      <div className="grid gap-3 md:grid-cols-2">
                        <div><p className="mb-1 text-xs font-medium">Previous value</p><pre className="max-h-56 overflow-auto rounded-xl bg-card p-3 text-[0.7rem]">{JSON.stringify(l.oldValue, null, 2) ?? "—"}</pre></div>
                        <div><p className="mb-1 text-xs font-medium">New value</p><pre className="max-h-56 overflow-auto rounded-xl bg-card p-3 text-[0.7rem]">{JSON.stringify(l.newValue, null, 2) ?? "—"}</pre></div>
                      </div>
                    </td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && (
        <div className="mt-3 flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">{data.total} records</span>
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button size="sm" variant="outline" disabled={page * 40 >= data.total} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </Gate>
  );
}
