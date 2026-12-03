"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { Download, FileBarChart, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/field";
import { PageHeader, StatCard } from "@/components/shared/page-header";
import { EmptyState, Spinner } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { api, fetcher } from "@/lib/api";
import { addDays, ago, fmtDate, hotelToday, inr } from "@/lib/format";
import type { RoomType } from "@/lib/types";

type Report = {
  id: number; type: string; title: string; from: string; to: string; generatedAt: string; empty: boolean;
  summary: { label: string; value: number; format: "number" | "currency" | "percent" | "decimal" }[];
  series?: { key: string; label: string; data: Record<string, unknown>[] };
  table: { columns: { key: string; label: string; format?: string }[]; rows: Record<string, unknown>[] };
};

const fmt = (v: unknown, f?: string) => {
  if (v == null) return "—";
  if (f === "currency") return inr(Number(v));
  if (f === "percent") return `${Number(v).toFixed(1)}%`;
  if (f === "decimal") return Number(v).toFixed(2);
  if (f === "date") return fmtDate(String(v), "d MMM yyyy");
  return String(v);
};

export default function ReportsPage() {
  const today = hotelToday();
  const { data: types } = useSWR<{ items: { key: string; label: string }[] }>("/reports/types", fetcher);
  const { data: roomTypes } = useSWR<{ items: RoomType[] }>("/rooms/types", fetcher);
  const { data: history, mutate: mutateHistory } = useSWR<{ items: { id: number; title: string; params: { from: string; to: string }; generatedByName: string; createdAt: string }[] }>("/reports/history", fetcher);
  const [type, setType] = useState("OCCUPANCY");
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const [roomTypeId, setRoomTypeId] = useState("all");
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    setBusy(true);
    try {
      setReport(await api<Report>("/reports/generate", { body: { type, from, to, ...(roomTypeId !== "all" ? { roomTypeId: Number(roomTypeId) } : {}) } }));
      void mutateHistory();
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  };
  const exportCsv = () => {
    if (!report) return;
    const cols = report.table.columns;
    const esc = (s: unknown) => `"${String(s ?? "").replace(/"/g, '""')}"`;
    const csv = [cols.map((c) => esc(c.label)).join(","), ...report.table.rows.map((r) => cols.map((c) => esc(r[c.key])).join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    Object.assign(document.createElement("a"), { href: url, download: `${report.type.toLowerCase()}-${report.from}-to-${report.to}.csv` }).click();
    URL.revokeObjectURL(url);
  };
  const isTimeSeries = !!report?.series?.data[0] && "date" in report.series.data[0];
  const config = { [report?.series?.key ?? "value"]: { label: report?.series?.label ?? "", color: "var(--chart-1)" } } satisfies ChartConfig;

  return (
    <Gate perms={["reports.view"]}>
      <PageHeader eyebrow="Analytics" title="Reports" description="Operational, financial and performance reports over any period. Each generated report is recorded for traceability." />
      <div className="no-print surface mb-6 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto] lg:items-end">
        <Field label="Report">{() => (<Select value={type} onValueChange={setType}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{types?.items.map((t) => <SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>)}</SelectContent></Select>)}</Field>
        <Field label="From">{(i) => <Input id={i} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label="To">{(i) => <Input id={i} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />}</Field>
        <Field label="Room type">{() => (<Select value={roomTypeId} onValueChange={setRoomTypeId} disabled={!["OCCUPANCY", "RESERVATIONS"].includes(type)}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All</SelectItem>{roomTypes?.items.map((t) => <SelectItem key={t.id} value={String(t.id)}>{t.name}</SelectItem>)}</SelectContent></Select>)}</Field>
        <Button onClick={generate} disabled={busy}>{busy ? <Spinner /> : <FileBarChart />} Generate</Button>
      </div>

      {!report ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_20rem]">
          <EmptyState icon={FileBarChart} title="Choose a report and period">Try “Occupancy & ADR” for the last 30 days, or “Revenue & collections”.</EmptyState>
          <div className="surface p-4">
            <p className="mb-2 text-sm font-medium">Recently generated</p>
            <ul className="grid gap-2 text-sm">{history?.items.slice(0, 8).map((h) => <li key={h.id}><p>{h.title}</p><p className="text-xs text-muted-foreground">{h.params.from} → {h.params.to} · {h.generatedByName} · {ago(h.createdAt)}</p></li>)}</ul>
          </div>
        </div>
      ) : (
        <div className="grid gap-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="display text-3xl text-ink">{report.title}</h2>
              <p className="text-sm text-muted-foreground">{fmtDate(report.from)} – {fmtDate(report.to)} · generated {fmtDate(report.generatedAt, "d MMM yyyy, h:mm a")}</p>
            </div>
            <div className="no-print flex gap-2"><Button variant="outline" size="sm" onClick={exportCsv}><Download /> CSV</Button><Button variant="outline" size="sm" onClick={() => window.print()}><Printer /> Print</Button></div>
          </div>
          {report.empty && <p className="rounded-xl bg-amber-50 px-4 py-2 text-sm text-amber-800">No matching data for this period.</p>}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">{report.summary.map((s) => <StatCard key={s.label} label={s.label} value={fmt(s.value, s.format)} />)}</div>
          {report.series && report.series.data.length > 0 && (
            <section className="surface p-5">
              <p className="mb-3 text-sm font-medium">{report.series.label}</p>
              <ChartContainer config={config} className="h-72 w-full">
                {isTimeSeries ? (
                  <LineChart data={report.series.data.map((d) => ({ ...d, day: fmtDate(String(d.date), "d MMM") }))} margin={{ left: 0, right: 8 }}>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis dataKey="day" tickLine={false} axisLine={false} minTickGap={24} fontSize={11} />
                    <YAxis tickLine={false} axisLine={false} fontSize={11} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Line dataKey={report.series.key} type="monotone" stroke={`var(--color-${report.series.key})`} strokeWidth={2.2} dot={false} />
                  </LineChart>
                ) : (
                  <BarChart data={report.series.data} margin={{ left: 0, right: 8 }}>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} />
                    <YAxis tickLine={false} axisLine={false} fontSize={11} allowDecimals={false} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Bar dataKey="value" fill={`var(--color-${report.series.key})`} radius={[6, 6, 0, 0]} />
                  </BarChart>
                )}
              </ChartContainer>
            </section>
          )}
          <section className="surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">{report.table.columns.map((c) => <th key={c.key} className="p-3 font-medium">{c.label}</th>)}</tr></thead>
              <tbody>{report.table.rows.map((r, i) => <tr key={i} className="border-b last:border-0">{report.table.columns.map((c) => <td key={c.key} className="p-3 tabular-nums">{fmt(r[c.key], c.format)}</td>)}</tr>)}</tbody>
            </table>
            {!report.table.rows.length && <p className="p-6 text-center text-sm text-muted-foreground">No rows.</p>}
          </section>
          <Button variant="ghost" className="no-print justify-self-start" onClick={() => setReport(null)}>← New report</Button>
        </div>
      )}
    </Gate>
  );
}
