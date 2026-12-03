"use client";

import Link from "next/link";
import useSWR from "swr";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ArrowRight, BedDouble, CalendarCheck, CalendarX, IndianRupee, Users } from "lucide-react";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { PageHeader, StatCard } from "@/components/shared/page-header";
import { ROOM_STATUS_DOT, StatusBadge } from "@/components/shared/status-badge";
import { ErrorState, LoadingBlock } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { fetcher } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, inr, label } from "@/lib/format";

type Dashboard = {
  date: string;
  rooms: { total: number; occupied: number; ready: number; cleaning: number; unavailable: number };
  occupancy: number;
  statusBreakdown: { status: string; n: number }[];
  frontDesk: { arrivals: number; overdue: number; departures: number; inHouse: number; guests: number };
  revenue: { today: number; monthToDate: number; series: { date: string; amount: number }[] } | null;
  open: Record<string, number>;
  forecast: { date: string; sold: number; occupancy: number }[];
  myTasks: { id: number; task_type: string; priority: string; status: string; number: string }[];
  myTickets: { id: number; code: string; priority: string; status: string; issue_type: string; number: string | null }[];
};

const occConfig = { occupancy: { label: "Occupancy %", color: "var(--chart-1)" } } satisfies ChartConfig;
const revConfig = { amount: { label: "Collected", color: "var(--chart-2)" } } satisfies ChartConfig;

export default function DashboardPage() {
  const { user, can } = useAuth();
  const { data, error, mutate } = useSWR<Dashboard>("/dashboard", fetcher, { refreshInterval: 60_000 });
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: false }).format(new Date()));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  const queues = [
    { key: "hk", label: "Housekeeping tasks open", href: "/console/housekeeping", perms: ["housekeeping.manage", "housekeeping.work"] },
    { key: "hk_inspect", label: "Rooms awaiting inspection", href: "/console/housekeeping", perms: ["housekeeping.manage"] },
    { key: "services", label: "Guest requests open", href: "/console/services", perms: ["services.manage"] },
    { key: "orders", label: "Kitchen orders in progress", href: "/console/restaurant", perms: ["restaurant.manage"] },
    { key: "maintenance", label: "Maintenance tickets open", href: "/console/maintenance", perms: ["maintenance.report", "maintenance.manage"] },
    { key: "complaints", label: "Complaints open", href: "/console/complaints", perms: ["tickets.manage"] },
    { key: "low_stock", label: "Items below reorder level", href: "/console/inventory", perms: ["inventory.manage"] },
    { key: "refunds", label: "Refunds awaiting approval", href: "/console/billing?tab=refunds", perms: ["refunds.approve", "refunds.request"] },
    { key: "reviews", label: "Reviews to moderate", href: "/console/reviews", perms: ["reviews.moderate"] },
  ].filter((q) => can(...q.perms));

  return (
    <Gate perms={["dashboard.view"]}>
      <PageHeader eyebrow={data ? fmtDate(data.date, "EEEE, d MMMM yyyy") : "Today"} title={`${greeting}, ${user?.fullName.split(" ")[0]}`} description="Live view of the house. Figures refresh every minute." />
      {error ? <ErrorState error={error} retry={() => mutate()} /> : !data ? <LoadingBlock rows={6} /> : (
        <div className="grid grid-cols-1 gap-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Occupancy now" value={`${data.occupancy.toFixed(0)}%`} icon={BedDouble} tone="brass" hint={`${data.rooms.occupied} of ${data.rooms.total} rooms · ${data.rooms.ready} ready to sell`} />
            <StatCard label="In-house guests" value={data.frontDesk.guests} icon={Users} hint={`${data.frontDesk.inHouse} occupied stays`} />
            <StatCard label="Arrivals today" value={data.frontDesk.arrivals} icon={CalendarCheck} tone="patina" hint={data.frontDesk.overdue ? <span className="text-rose-600">{data.frontDesk.overdue} overdue from earlier dates</span> : "All on schedule"} />
            {data.revenue ? (
              <StatCard label="Collected today" value={inr(data.revenue.today)} icon={IndianRupee} tone="brass" hint={`${inr(data.revenue.monthToDate)} month to date`} />
            ) : (
              <StatCard label="Departures today" value={data.frontDesk.departures} icon={CalendarX} hint="Due to check out" />
            )}
          </div>

          {(data.myTasks.length > 0 || data.myTickets.length > 0) && (
            <section className="surface p-5">
              <h2 className="font-display text-2xl text-ink">Assigned to you</h2>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {data.myTasks.map((t) => (
                  <li key={`t${t.id}`}><Link href="/console/housekeeping" className="flex items-center gap-3 rounded-xl border px-4 py-3 text-sm hover:border-brass/50"><span className="font-medium">Room {t.number}</span> {label(t.task_type)} <span className="ml-auto flex gap-1.5"><StatusBadge status={t.priority} /><StatusBadge status={t.status} /></span></Link></li>
                ))}
                {data.myTickets.map((t) => (
                  <li key={`m${t.id}`}><Link href="/console/maintenance" className="flex items-center gap-3 rounded-xl border px-4 py-3 text-sm hover:border-brass/50"><span className="font-medium">{t.code}</span> {t.number ? `Room ${t.number}` : ""} · {label(t.issue_type)} <span className="ml-auto flex gap-1.5"><StatusBadge status={t.priority} /><StatusBadge status={t.status} /></span></Link></li>
                ))}
              </ul>
            </section>
          )}

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.4fr_1fr]">
            <section className="surface p-5">
              <div className="mb-4 flex items-baseline justify-between">
                <h2 className="font-display text-2xl text-ink">14-day occupancy forecast</h2>
                <span className="text-xs text-muted-foreground">From confirmed reservations</span>
              </div>
              <ChartContainer config={occConfig} className="h-64 w-full">
                <BarChart data={data.forecast.map((f) => ({ ...f, day: fmtDate(f.date, "d MMM") }))} margin={{ left: -18, right: 4 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" />
                  <XAxis dataKey="day" tickLine={false} axisLine={false} interval={1} fontSize={11} />
                  <YAxis tickLine={false} axisLine={false} domain={[0, 100]} unit="%" fontSize={11} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Bar dataKey="occupancy" fill="var(--color-occupancy)" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ChartContainer>
            </section>
            <section className="surface p-5">
              <div className="mb-4 flex items-baseline justify-between">
                <h2 className="font-display text-2xl text-ink">Room status</h2>
                {can("rooms.status", "rooms.manage") && <Link href="/console/rooms" className="text-xs text-brass-deep hover:underline">Room board →</Link>}
              </div>
              <div className="flex h-3 overflow-hidden rounded-full bg-muted">
                {data.statusBreakdown.map((s) => (
                  <span key={s.status} className={ROOM_STATUS_DOT[s.status]} style={{ width: `${(s.n / data.rooms.total) * 100}%` }} title={`${label(s.status)}: ${s.n}`} />
                ))}
              </div>
              <ul className="mt-5 grid grid-cols-2 gap-3">
                {data.statusBreakdown.map((s) => (
                  <li key={s.status} className="flex items-center gap-2 text-sm">
                    <span className={`size-2.5 rounded-full ${ROOM_STATUS_DOT[s.status]}`} />
                    {label(s.status)}
                    <span className="ml-auto font-display text-xl text-ink">{s.n}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_1.4fr]">
            <section className="surface p-5">
              <h2 className="mb-3 font-display text-2xl text-ink">Work queues</h2>
              <ul className="divide-y">
                {queues.map((q) => (
                  <li key={q.key}>
                    <Link href={q.href} className="group flex items-center gap-3 py-2.5 text-sm">
                      <span className={`font-display text-2xl tabular-nums ${data.open[q.key] ? "text-ink" : "text-muted-foreground/50"}`}>{data.open[q.key] ?? 0}</span>
                      <span className="text-foreground/80">{q.label}</span>
                      <ArrowRight className="ml-auto size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
            {data.revenue ? (
              <section className="surface p-5">
                <div className="mb-4 flex items-baseline justify-between">
                  <h2 className="font-display text-2xl text-ink">Collections, last 14 days</h2>
                  <span className="text-xs text-muted-foreground">Deposits, invoices & restaurant</span>
                </div>
                <ChartContainer config={revConfig} className="h-64 w-full">
                  <AreaChart data={data.revenue.series.map((r) => ({ ...r, day: fmtDate(r.date, "d MMM") }))} margin={{ left: 4, right: 4 }}>
                    <defs>
                      <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--color-amount)" stopOpacity={0.35} />
                        <stop offset="100%" stopColor="var(--color-amount)" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis dataKey="day" tickLine={false} axisLine={false} interval={1} fontSize={11} />
                    <YAxis tickLine={false} axisLine={false} fontSize={11} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} />
                    <ChartTooltip content={<ChartTooltipContent formatter={(v) => inr(Number(v))} />} />
                    <Area dataKey="amount" type="monotone" stroke="var(--color-amount)" strokeWidth={2} fill="url(#rev)" />
                  </AreaChart>
                </ChartContainer>
              </section>
            ) : (
              <section className="surface grid grid-cols-2 gap-4 p-5">
                <StatBox label="Departures today" value={data.frontDesk.departures} />
                <StatBox label="Rooms being cleaned" value={data.rooms.cleaning} />
                <StatBox label="Ready rooms" value={data.rooms.ready} />
                <StatBox label="Out of service / blocked" value={data.rooms.unavailable} />
              </section>
            )}
          </div>
        </div>
      )}
    </Gate>
  );
}

function StatBox({ label: l, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl bg-muted/50 p-4">
      <p className="text-xs text-muted-foreground">{l}</p>
      <p className="mt-1 font-display text-3xl text-ink">{value}</p>
    </div>
  );
}
