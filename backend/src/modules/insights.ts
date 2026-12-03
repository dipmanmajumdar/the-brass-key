import { Router } from "express";
import { z } from "zod";
import { and, desc, eq, gte, ilike, lte, or, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import * as schema from "../db/schema.js";
import { auditLogs, backups, reportRuns, settings, users } from "../db/schema.js";
import { hasPerm, me, requirePerm, type AuthUser } from "../middleware/auth.js";
import { parseBody, parseQuery, zDate, zPage } from "../middleware/validate.js";
import { audit } from "../lib/audit.js";
import { addDays, nightsBetween, today } from "../lib/dates.js";
import { badRequest, notFound, unprocessable } from "../lib/errors.js";
import { round2 } from "../lib/money.js";
import { SETTING_DEFAULTS, getAllSettings, getSetting, type SettingKey } from "../lib/settings.js";

export const dashboardRouter = Router();
export const reportsRouter = Router();
export const auditRouter = Router();
export const systemRouter = Router();

type Row = Record<string, unknown>;
const q = async <T extends Row = Row>(query: ReturnType<typeof sql>) => (await db.execute<T>(query)).rows;
const num = (v: unknown) => Number(v ?? 0);

/* ═════════════ Dashboard ═════════════ */

dashboardRouter.get("/", ...requirePerm("dashboard.view"), async (req, res) => {
  const user = me(req);
  const d = today();
  const [rooms] = await q(sql`select count(*) filter (where active) as total,
      count(*) filter (where active and status = 'OCCUPIED') as occupied,
      count(*) filter (where active and status in ('VACANT','INSPECTED')) as ready,
      count(*) filter (where active and status = 'CLEANING') as cleaning,
      count(*) filter (where active and status in ('OUT_OF_SERVICE','BLOCKED')) as unavailable
      from rooms`);
  const statusBreakdown = await q(sql`select status, count(*)::int as n from rooms where active group by status order by status`);
  const [fd] = await q(sql`select
      count(*) filter (where status = 'CONFIRMED' and check_in = ${d}) as arrivals,
      count(*) filter (where status = 'CONFIRMED' and check_in < ${d}) as overdue,
      count(*) filter (where status = 'CHECKED_IN' and check_out <= ${d}) as departures,
      count(*) filter (where status = 'CHECKED_IN') as in_house,
      coalesce(sum(adults + children) filter (where status = 'CHECKED_IN'), 0) as guests
      from reservations`);
  const [money] = await q(sql`select
      coalesce(sum(amount) filter (where (created_at at time zone 'Asia/Kolkata')::date = ${d}), 0) as today,
      coalesce(sum(amount) filter (where (created_at at time zone 'Asia/Kolkata')::date >= date_trunc('month', ${d}::date)), 0) as mtd
      from payments where status = 'SUCCESS'`);
  const [open] = await q(sql`select
      (select count(*) from housekeeping_tasks where status in ('PENDING','IN_PROGRESS')) as hk,
      (select count(*) from housekeeping_tasks where status = 'DONE') as hk_inspect,
      (select count(*) from service_requests where status in ('OPEN','ASSIGNED','IN_PROGRESS')) as services,
      (select count(*) from maintenance_tickets where status in ('OPEN','ASSIGNED','IN_PROGRESS')) as maintenance,
      (select count(*) from tickets where status in ('OPEN','IN_PROGRESS','ESCALATED')) as complaints,
      (select count(*) from inventory_items where active and quantity <= reorder_level) as low_stock,
      (select count(*) from refunds where status = 'PENDING') as refunds,
      (select count(*) from orders where status in ('PLACED','PREPARING','READY')) as orders,
      (select count(*) from reviews where status = 'PENDING') as reviews`);
  // 14-day forward occupancy from reservations' nightly breakdown.
  const forecast = await q(sql`
    select d::date as date,
      (select count(*) from reservations r where r.status in ('CONFIRMED','CHECKED_IN','CHECKED_OUT') and r.check_in <= d::date and r.check_out > d::date) as sold
    from generate_series(${d}::date, ${addDays(d, 13)}::date, interval '1 day') d`);
  const revenue = await q(sql`
    select d::date as date, coalesce((select sum(amount) from payments p where p.status = 'SUCCESS' and (p.created_at at time zone 'Asia/Kolkata')::date = d::date), 0) as amount
    from generate_series(${addDays(d, -13)}::date, ${d}::date, interval '1 day') d`);
  const total = num(rooms.total);
  const myTasks = hasPerm(user, "housekeeping.work")
    ? await q(sql`select t.id, t.task_type, t.priority, t.status, r.number from housekeeping_tasks t join rooms r on r.id = t.room_id where t.assigned_to = ${user.id} and t.status in ('PENDING','IN_PROGRESS') order by t.created_at`)
    : [];
  const myTickets = hasPerm(user, "maintenance.manage")
    ? await q(sql`select m.id, m.code, m.priority, m.status, m.issue_type, r.number from maintenance_tickets m left join rooms r on r.id = m.room_id where m.assigned_to = ${user.id} and m.status in ('ASSIGNED','IN_PROGRESS')`)
    : [];
  res.json({
    date: d,
    rooms: { total, occupied: num(rooms.occupied), ready: num(rooms.ready), cleaning: num(rooms.cleaning), unavailable: num(rooms.unavailable) },
    occupancy: total ? round2((num(rooms.occupied) / total) * 100) : 0,
    statusBreakdown,
    frontDesk: { arrivals: num(fd.arrivals), overdue: num(fd.overdue), departures: num(fd.departures), inHouse: num(fd.in_house), guests: num(fd.guests) },
    revenue: hasPerm(user, "reports.view", "billing.manage") ? { today: num(money.today), monthToDate: num(money.mtd), series: revenue.map((r) => ({ date: r.date, amount: num(r.amount) })) } : null,
    open: Object.fromEntries(Object.entries(open).map(([k, v]) => [k, num(v)])),
    forecast: forecast.map((f) => ({ date: f.date, sold: num(f.sold), occupancy: total ? Math.round((num(f.sold) / total) * 100) : 0 })),
    myTasks,
    myTickets,
  });
});

/* ═════════════ Reports (FR 1.27) ═════════════ */

export const REPORT_TYPES = {
  OCCUPANCY: "Occupancy & ADR",
  REVENUE: "Revenue & collections",
  RESERVATIONS: "Reservations & cancellations",
  HOUSEKEEPING: "Housekeeping performance",
  INVENTORY: "Inventory & stock",
  RESTAURANT: "Restaurant & in-room dining",
  MAINTENANCE: "Maintenance",
  SATISFACTION: "Guest satisfaction",
  STAFF: "Staff performance",
} as const;
type ReportType = keyof typeof REPORT_TYPES;

type Report = {
  summary: { label: string; value: number; format: "number" | "currency" | "percent" | "decimal" }[];
  series?: { key: string; label: string; data: Row[] };
  table: { columns: { key: string; label: string; format?: string }[]; rows: Row[] };
};

async function buildReport(type: ReportType, from: string, to: string, filters: { roomTypeId?: number }): Promise<Report> {
  const end = addDays(to, 1);
  const days = nightsBetween(from, end);
  const rtFilter = filters.roomTypeId ? sql`and r.room_type_id = ${filters.roomTypeId}` : sql``;
  switch (type) {
    case "OCCUPANCY": {
      const [{ rooms }] = await q(sql`select count(*)::int as rooms from rooms where active ${filters.roomTypeId ? sql`and room_type_id = ${filters.roomTypeId}` : sql``}`);
      const rows = await q(sql`
        with nights as (
          select (n->>'date')::date as d, (n->>'rate')::numeric as rate, r.discount_total / greatest(r.nights,1) as disc
          from reservations r, jsonb_array_elements(r.nightly) n
          where r.status in ('CONFIRMED','CHECKED_IN','CHECKED_OUT') ${rtFilter}
        )
        select g::date as date, count(n.d)::int as sold, coalesce(sum(n.rate - n.disc),0)::numeric(12,2) as revenue
        from generate_series(${from}::date, ${to}::date, interval '1 day') g left join nights n on n.d = g::date
        group by g order by g`);
      const data = rows.map((r) => {
        const sold = num(r.sold);
        const revenue = num(r.revenue);
        return { date: r.date, sold, occupancy: rooms ? round2((sold / num(rooms)) * 100) : 0, adr: sold ? round2(revenue / sold) : 0, revpar: rooms ? round2(revenue / num(rooms)) : 0, revenue };
      });
      const sold = data.reduce((a, r) => a + r.sold, 0);
      const revenue = round2(data.reduce((a, r) => a + r.revenue, 0));
      const capacity = num(rooms) * days;
      return {
        summary: [
          { label: "Average occupancy", value: capacity ? round2((sold / capacity) * 100) : 0, format: "percent" },
          { label: "Room nights sold", value: sold, format: "number" },
          { label: "ADR", value: sold ? round2(revenue / sold) : 0, format: "currency" },
          { label: "RevPAR", value: capacity ? round2(revenue / capacity) : 0, format: "currency" },
        ],
        series: { key: "occupancy", label: "Occupancy %", data },
        table: {
          columns: [
            { key: "date", label: "Date", format: "date" },
            { key: "sold", label: "Rooms sold" },
            { key: "occupancy", label: "Occupancy %", format: "percent" },
            { key: "adr", label: "ADR", format: "currency" },
            { key: "revpar", label: "RevPAR", format: "currency" },
          ],
          rows: data,
        },
      };
    }
    case "REVENUE": {
      const rows = await q(sql`
        select g::date as date,
          coalesce(sum(p.amount) filter (where p.purpose = 'DEPOSIT'),0) as deposits,
          coalesce(sum(p.amount) filter (where p.purpose = 'INVOICE'),0) as invoices,
          coalesce(sum(p.amount) filter (where p.purpose = 'ORDER'),0) as restaurant,
          coalesce(sum(p.amount),0) as total
        from generate_series(${from}::date, ${to}::date, interval '1 day') g
        left join payments p on p.status = 'SUCCESS' and (p.created_at at time zone 'Asia/Kolkata')::date = g::date
        group by g order by g`);
      const [ref] = await q(sql`select coalesce(sum(amount),0) as total from refunds where status = 'PROCESSED' and (processed_at at time zone 'Asia/Kolkata')::date between ${from} and ${to}`);
      const [inv] = await q(sql`select count(*)::int as n, coalesce(sum(total),0) as total, coalesce(sum(tax_total),0) as tax, coalesce(sum(balance) filter (where balance > 0),0) as outstanding
        from invoices where status <> 'DRAFT' and (issued_at at time zone 'Asia/Kolkata')::date between ${from} and ${to}`);
      const methods = await q(sql`select method, count(*)::int as n, coalesce(sum(amount),0) as amount from payments where status = 'SUCCESS' and (created_at at time zone 'Asia/Kolkata')::date between ${from} and ${to} group by method order by amount desc`);
      const data = rows.map((r) => ({ date: r.date, deposits: num(r.deposits), invoices: num(r.invoices), restaurant: num(r.restaurant), total: num(r.total) }));
      const collected = round2(data.reduce((a, r) => a + r.total, 0));
      return {
        summary: [
          { label: "Collected", value: collected, format: "currency" },
          { label: "Refunded", value: num(ref.total), format: "currency" },
          { label: "Invoiced", value: num(inv.total), format: "currency" },
          { label: "Taxes invoiced", value: num(inv.tax), format: "currency" },
          { label: "Outstanding", value: num(inv.outstanding), format: "currency" },
        ],
        series: { key: "total", label: "Collections (₹)", data },
        table: {
          columns: [
            { key: "method", label: "Payment method" },
            { key: "n", label: "Transactions" },
            { key: "amount", label: "Amount", format: "currency" },
          ],
          rows: methods.map((m) => ({ method: m.method, n: num(m.n), amount: num(m.amount) })),
        },
      };
    }
    case "RESERVATIONS": {
      const base = sql`from reservations r where (r.created_at at time zone 'Asia/Kolkata')::date between ${from} and ${to} ${rtFilter}`;
      const [s] = await q(sql`select count(*)::int as total, count(*) filter (where status = 'CANCELLED')::int as cancelled,
        count(*) filter (where status = 'NO_SHOW')::int as no_show, coalesce(avg(nights),0)::numeric(6,2) as los,
        coalesce(avg(check_in - (created_at at time zone 'Asia/Kolkata')::date),0)::numeric(6,1) as lead, coalesce(sum(grand_total) filter (where status <> 'CANCELLED'),0) as value ${base}`);
      const byType = await q(sql`select t.name as room_type, count(*)::int as bookings, count(*) filter (where r.status = 'CANCELLED')::int as cancelled,
        coalesce(sum(r.grand_total) filter (where r.status <> 'CANCELLED'),0) as value
        from reservations r join room_types t on t.id = r.room_type_id where (r.created_at at time zone 'Asia/Kolkata')::date between ${from} and ${to} ${rtFilter} group by t.name order by bookings desc`);
      const bySource = await q(sql`select source as label, count(*)::int as value ${base} group by source`);
      return {
        summary: [
          { label: "Bookings", value: num(s.total), format: "number" },
          { label: "Cancellation rate", value: num(s.total) ? round2((num(s.cancelled) / num(s.total)) * 100) : 0, format: "percent" },
          { label: "Avg. length of stay", value: num(s.los), format: "decimal" },
          { label: "Avg. lead time (days)", value: num(s.lead), format: "decimal" },
          { label: "Booking value", value: num(s.value), format: "currency" },
        ],
        series: { key: "value", label: "Bookings by channel", data: bySource.map((b) => ({ label: b.label, value: num(b.value) })) },
        table: {
          columns: [
            { key: "room_type", label: "Room type" },
            { key: "bookings", label: "Bookings" },
            { key: "cancelled", label: "Cancelled" },
            { key: "value", label: "Value", format: "currency" },
          ],
          rows: byType.map((r) => ({ ...r, value: num(r.value) })),
        },
      };
    }
    case "HOUSEKEEPING": {
      const [s] = await q(sql`select count(*)::int as total, count(*) filter (where status in ('DONE','INSPECTED'))::int as done,
        count(*) filter (where inspection_result = 'PASS')::int as pass, count(*) filter (where inspection_result is not null)::int as inspected,
        coalesce(avg(extract(epoch from completed_at - started_at)/60) filter (where completed_at is not null and started_at is not null),0)::numeric(8,1) as minutes
        from housekeeping_tasks where (created_at at time zone 'Asia/Kolkata')::date between ${from} and ${to}`);
      const byType = await q(sql`select task_type as label, count(*)::int as value from housekeeping_tasks where (created_at at time zone 'Asia/Kolkata')::date between ${from} and ${to} group by task_type order by value desc`);
      const byStaff = await q(sql`select coalesce(u.full_name,'Unassigned') as staff, count(*)::int as tasks, count(*) filter (where t.status in ('DONE','INSPECTED'))::int as completed,
        coalesce(avg(extract(epoch from t.completed_at - t.started_at)/60) filter (where t.completed_at is not null),0)::numeric(8,1) as avg_minutes
        from housekeeping_tasks t left join users u on u.id = t.assigned_to where (t.created_at at time zone 'Asia/Kolkata')::date between ${from} and ${to} group by u.full_name order by tasks desc`);
      return {
        summary: [
          { label: "Tasks", value: num(s.total), format: "number" },
          { label: "Completed", value: num(s.done), format: "number" },
          { label: "Inspection pass rate", value: num(s.inspected) ? round2((num(s.pass) / num(s.inspected)) * 100) : 0, format: "percent" },
          { label: "Avg. minutes per task", value: num(s.minutes), format: "decimal" },
        ],
        series: { key: "value", label: "Tasks by type", data: byType.map((b) => ({ label: String(b.label).replace(/_/g, " "), value: num(b.value) })) },
        table: { columns: [{ key: "staff", label: "Staff" }, { key: "tasks", label: "Tasks" }, { key: "completed", label: "Completed" }, { key: "avg_minutes", label: "Avg. minutes", format: "decimal" }], rows: byStaff.map((r) => ({ ...r, avg_minutes: num(r.avg_minutes) })) },
      };
    }
    case "INVENTORY": {
      const [s] = await q(sql`select count(*)::int as items, coalesce(sum(quantity * unit_cost),0) as value, count(*) filter (where quantity <= reorder_level)::int as low from inventory_items where active`);
      const moves = await q(sql`select txn_type as label, count(*)::int as value from inventory_transactions where txn_date between ${from} and ${to} group by txn_type`);
      const items = await q(sql`select i.sku, i.name, i.category, i.quantity, i.unit, i.reorder_level, (i.quantity * i.unit_cost)::numeric(12,2) as value,
        coalesce((select -sum(t.quantity) from inventory_transactions t where t.item_id = i.id and t.txn_type = 'ISSUE' and t.txn_date between ${from} and ${to}),0) as issued
        from inventory_items i where i.active order by (i.quantity <= i.reorder_level) desc, i.name`);
      return {
        summary: [
          { label: "Stock items", value: num(s.items), format: "number" },
          { label: "Stock value", value: num(s.value), format: "currency" },
          { label: "Below reorder level", value: num(s.low), format: "number" },
        ],
        series: { key: "value", label: "Transactions by type", data: moves.map((m) => ({ label: m.label, value: num(m.value) })) },
        table: {
          columns: [
            { key: "sku", label: "SKU" },
            { key: "name", label: "Item" },
            { key: "quantity", label: "On hand" },
            { key: "reorder_level", label: "Reorder at" },
            { key: "issued", label: "Issued in period" },
            { key: "value", label: "Value", format: "currency" },
          ],
          rows: items.map((i) => ({ ...i, quantity: `${num(i.quantity)} ${i.unit}`, reorder_level: num(i.reorder_level), issued: num(i.issued), value: num(i.value) })),
        },
      };
    }
    case "RESTAURANT": {
      const [s] = await q(sql`select count(*)::int as orders, coalesce(sum(total),0) as revenue, coalesce(avg(total),0)::numeric(10,2) as avg,
        count(*) filter (where order_type = 'ROOM_SERVICE')::int as room_service
        from orders where status <> 'CANCELLED' and (created_at at time zone 'Asia/Kolkata')::date between ${from} and ${to}`);
      const top = await q(sql`select oi.name, sum(oi.quantity)::int as qty, sum(oi.amount) as revenue from order_items oi join orders o on o.id = oi.order_id
        where o.status <> 'CANCELLED' and (o.created_at at time zone 'Asia/Kolkata')::date between ${from} and ${to} group by oi.name order by qty desc limit 15`);
      return {
        summary: [
          { label: "Orders", value: num(s.orders), format: "number" },
          { label: "F&B revenue (incl. tax)", value: num(s.revenue), format: "currency" },
          { label: "Average order", value: num(s.avg), format: "currency" },
          { label: "In-room dining orders", value: num(s.room_service), format: "number" },
        ],
        series: { key: "value", label: "Top items (qty)", data: top.slice(0, 8).map((t) => ({ label: t.name, value: num(t.qty) })) },
        table: { columns: [{ key: "name", label: "Item" }, { key: "qty", label: "Quantity" }, { key: "revenue", label: "Revenue", format: "currency" }], rows: top.map((t) => ({ ...t, revenue: num(t.revenue) })) },
      };
    }
    case "MAINTENANCE": {
      const [s] = await q(sql`select count(*)::int as total, count(*) filter (where status in ('RESOLVED','CLOSED'))::int as resolved,
        count(*) filter (where status not in ('RESOLVED','CLOSED'))::int as open,
        coalesce(avg(extract(epoch from resolved_at - reported_at)/3600) filter (where resolved_at is not null),0)::numeric(8,1) as hours
        from maintenance_tickets where (reported_at at time zone 'Asia/Kolkata')::date between ${from} and ${to}`);
      const byType = await q(sql`select issue_type as label, count(*)::int as value from maintenance_tickets where (reported_at at time zone 'Asia/Kolkata')::date between ${from} and ${to} group by issue_type order by value desc`);
      const list = await q(sql`select m.code, coalesce(r.number, m.asset_name) as location, m.issue_type, m.priority, m.status, u.full_name as technician
        from maintenance_tickets m left join rooms r on r.id = m.room_id left join users u on u.id = m.assigned_to where (m.reported_at at time zone 'Asia/Kolkata')::date between ${from} and ${to} order by m.reported_at desc`);
      return {
        summary: [
          { label: "Tickets", value: num(s.total), format: "number" },
          { label: "Resolved", value: num(s.resolved), format: "number" },
          { label: "Open", value: num(s.open), format: "number" },
          { label: "Avg. hours to resolve", value: num(s.hours), format: "decimal" },
        ],
        series: { key: "value", label: "Tickets by issue type", data: byType.map((b) => ({ label: b.label, value: num(b.value) })) },
        table: { columns: [{ key: "code", label: "Ticket" }, { key: "location", label: "Room / asset" }, { key: "issue_type", label: "Issue" }, { key: "priority", label: "Priority" }, { key: "status", label: "Status" }, { key: "technician", label: "Technician" }], rows: list },
      };
    }
    case "SATISFACTION": {
      const [s] = await q(sql`select count(*)::int as n, coalesce(avg(rating),0)::numeric(3,2) as overall, coalesce(avg(room_rating),0)::numeric(3,2) as room,
        coalesce(avg(service_rating),0)::numeric(3,2) as service, coalesce(avg(dining_rating),0)::numeric(3,2) as dining
        from reviews where status = 'APPROVED' and (created_at at time zone 'Asia/Kolkata')::date between ${from} and ${to}`);
      const complaints = await q(sql`select category, count(*)::int as tickets, count(*) filter (where status in ('RESOLVED','CLOSED'))::int as resolved,
        count(*) filter (where escalation_level > 0)::int as escalated from tickets where (created_at at time zone 'Asia/Kolkata')::date between ${from} and ${to} group by category order by tickets desc`);
      const dist = await q(sql`select rating as label, count(*)::int as value from reviews where status = 'APPROVED' and (created_at at time zone 'Asia/Kolkata')::date between ${from} and ${to} group by rating order by rating`);
      return {
        summary: [
          { label: "Reviews", value: num(s.n), format: "number" },
          { label: "Overall rating", value: num(s.overall), format: "decimal" },
          { label: "Room", value: num(s.room), format: "decimal" },
          { label: "Service", value: num(s.service), format: "decimal" },
          { label: "Dining", value: num(s.dining), format: "decimal" },
        ],
        series: { key: "value", label: "Rating distribution", data: dist.map((d) => ({ label: `${d.label}★`, value: num(d.value) })) },
        table: { columns: [{ key: "category", label: "Complaint category" }, { key: "tickets", label: "Tickets" }, { key: "resolved", label: "Resolved" }, { key: "escalated", label: "Escalated" }], rows: complaints },
      };
    }
    case "STAFF": {
      const rows = await q(sql`
        select u.full_name as name, s.department, s.designation,
          (select count(*) from shifts sh where sh.staff_id = s.id and sh.duty_date between ${from} and ${to})::int as shifts,
          (select count(*) from shifts sh where sh.staff_id = s.id and sh.duty_date between ${from} and ${to} and sh.attendance = 'PRESENT')::int as present,
          ((select count(*) from housekeeping_tasks t where t.assigned_to = u.id and t.status in ('DONE','INSPECTED') and (t.updated_at at time zone 'Asia/Kolkata')::date between ${from} and ${to})
          + (select count(*) from service_requests r where r.assigned_to = u.id and r.status = 'COMPLETED' and (r.updated_at at time zone 'Asia/Kolkata')::date between ${from} and ${to})
          + (select count(*) from maintenance_tickets m where m.assigned_to = u.id and m.status in ('RESOLVED','CLOSED') and (m.updated_at at time zone 'Asia/Kolkata')::date between ${from} and ${to})
          + (select count(*) from stays st where (st.checked_in_by = u.id and (st.check_in_at at time zone 'Asia/Kolkata')::date between ${from} and ${to}))
          + (select count(*) from stays st where (st.checked_out_by = u.id and (st.check_out_at at time zone 'Asia/Kolkata')::date between ${from} and ${to})))::int as completed
        from staff s join users u on u.id = s.user_id where s.status <> 'INACTIVE' order by completed desc, u.full_name`);
      const shifts = rows.reduce((a, r) => a + num(r.shifts), 0);
      const present = rows.reduce((a, r) => a + num(r.present), 0);
      return {
        summary: [
          { label: "Active staff", value: rows.length, format: "number" },
          { label: "Shifts rostered", value: shifts, format: "number" },
          { label: "Attendance", value: shifts ? round2((present / shifts) * 100) : 0, format: "percent" },
          { label: "Work items completed", value: rows.reduce((a, r) => a + num(r.completed), 0), format: "number" },
        ],
        series: { key: "value", label: "Work completed", data: rows.slice(0, 8).map((r) => ({ label: String(r.name).split(" ")[0], value: num(r.completed) })) },
        table: { columns: [{ key: "name", label: "Staff" }, { key: "department", label: "Department" }, { key: "designation", label: "Designation" }, { key: "shifts", label: "Shifts" }, { key: "present", label: "Present" }, { key: "completed", label: "Work completed" }], rows },
      };
    }
  }
}

reportsRouter.get("/types", ...requirePerm("reports.view"), (_req, res) => {
  res.json({ items: Object.entries(REPORT_TYPES).map(([key, label]) => ({ key, label })) });
});

reportsRouter.post("/generate", ...requirePerm("reports.view"), async (req, res) => {
  const body = parseBody(
    z
      .object({ type: z.enum(Object.keys(REPORT_TYPES) as [ReportType, ...ReportType[]]), from: zDate, to: zDate, roomTypeId: z.coerce.number().int().optional() })
      .refine((b) => b.to >= b.from, { message: "Invalid criteria: end date must be on or after start date", path: ["to"] })
      .refine((b) => nightsBetween(b.from, b.to) <= 366, { message: "Reports cover at most one year", path: ["to"] }),
    req,
  );
  const report = await buildReport(body.type, body.from, body.to, { roomTypeId: body.roomTypeId });
  const empty = !report.table.rows.length && report.summary.every((s) => !s.value);
  const [run] = await db
    .insert(reportRuns)
    .values({ reportType: body.type, params: body, summary: report.summary, generatedBy: me(req).id })
    .returning();
  await audit({ actor: me(req), action: "REPORT_GENERATED", entityType: "report", entityId: run.id, newValue: body });
  res.json({ id: run.id, type: body.type, title: REPORT_TYPES[body.type], from: body.from, to: body.to, generatedAt: run.createdAt, empty, ...report });
});

reportsRouter.get("/history", ...requirePerm("reports.view"), async (_req, res) => {
  const rows = await db
    .select({ r: reportRuns, by: users.fullName })
    .from(reportRuns)
    .leftJoin(users, eq(users.id, reportRuns.generatedBy))
    .orderBy(desc(reportRuns.createdAt))
    .limit(20);
  res.json({ items: rows.map((r) => ({ ...r.r, generatedByName: r.by, title: REPORT_TYPES[r.r.reportType as ReportType] })) });
});

/* ═════════════ Audit log (FR 1.28) ═════════════ */

auditRouter.get("/", ...requirePerm("audit.view"), async (req, res) => {
  const p = parseQuery(zPage.extend({ entityType: z.string().optional(), action: z.string().optional(), result: z.string().optional(), from: zDate.optional(), to: zDate.optional() }), req);
  const where = and(
    p.entityType ? eq(auditLogs.entityType, p.entityType) : undefined,
    p.action ? ilike(auditLogs.action, `%${p.action}%`) : undefined,
    p.result ? eq(auditLogs.result, p.result) : undefined,
    p.from ? gte(auditLogs.createdAt, new Date(`${p.from}T00:00:00+05:30`)) : undefined,
    p.to ? lte(auditLogs.createdAt, new Date(`${p.to}T23:59:59+05:30`)) : undefined,
    p.q ? or(ilike(auditLogs.actorName, `%${p.q}%`), ilike(auditLogs.entityId, `%${p.q}%`)) : undefined,
  );
  const rows = await db.select().from(auditLogs).where(where).orderBy(desc(auditLogs.id)).limit(p.pageSize).offset((p.page - 1) * p.pageSize);
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(auditLogs).where(where);
  const entityTypes = await q(sql`select distinct entity_type from audit_logs order by 1`);
  await audit({ actor: me(req), action: "AUDIT_VIEWED", entityType: "audit_log", newValue: { page: p.page } });
  res.json({ items: rows, total, page: p.page, pageSize: p.pageSize, entityTypes: entityTypes.map((e) => e.entity_type) });
});

/* ═════════════ System configuration & backup (FR 1.30) ═════════════ */

systemRouter.get("/public", async (_req, res) => {
  const all = await getAllSettings();
  const pick = ["hotel_name", "hotel_address", "hotel_phone", "hotel_email", "check_in_time", "check_out_time", "free_cancellation_hours", "deposit_percent", "non_refundable_discount_percent"];
  res.json(Object.fromEntries(all.filter((s) => pick.includes(s.key)).map((s) => [s.key, s.value])));
});

systemRouter.get("/settings", ...requirePerm("system.manage"), async (_req, res) => {
  res.json({ items: await getAllSettings() });
});

systemRouter.put("/settings/:key", ...requirePerm("system.manage"), async (req, res) => {
  const key = String(req.params.key) as SettingKey;
  if (!(key in SETTING_DEFAULTS)) throw notFound("Setting");
  const { value } = parseBody(z.object({ value: z.union([z.string(), z.number(), z.boolean()]) }), req);
  const def = SETTING_DEFAULTS[key].value;
  if (typeof value !== typeof def) throw badRequest(`Invalid configuration: ${key} expects a ${typeof def}`);
  if (typeof value === "number" && (value < 0 || !Number.isFinite(value))) throw badRequest("Value must be a non-negative number");
  if (typeof value === "string" && !value.trim()) throw badRequest("Value cannot be empty");
  const ranges: Partial<Record<SettingKey, [number, number]>> = {
    late_checkout_after_hour: [0, 23], deposit_percent: [0, 100], free_cancellation_hours: [0, 720], late_cancellation_nights: [0, 7],
    non_refundable_discount_percent: [0, 50], max_stay_nights: [1, 90], booking_window_days: [7, 730], max_failed_logins: [3, 20], backup_retention_days: [1, 365],
  };
  const range = ranges[key];
  if (range && typeof value === "number" && (value < range[0] || value > range[1])) throw badRequest(`Invalid configuration: ${key} must be between ${range[0]} and ${range[1]}`);
  if (key === "backup_schedule" && !["OFF", "DAILY", "WEEKLY"].includes(String(value))) throw badRequest("Schedule must be OFF, DAILY or WEEKLY");
  if ((key === "check_in_time" || key === "check_out_time") && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(value))) throw badRequest("Use HH:MM (24-hour) format");
  const old = await getSetting(key);
  await db
    .insert(settings)
    .values({ key, value, description: SETTING_DEFAULTS[key].description, updatedBy: me(req).id })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedBy: me(req).id, updatedAt: new Date() } });
  await audit({ actor: me(req), action: "SETTING_CHANGED", entityType: "setting", entityId: key, oldValue: old, newValue: value });
  res.json({ key, value });
});

const BACKUP_SCOPES = {
  CONFIGURATION: ["settings", "roles", "roomTypes", "seasonalRates", "rooms", "chargeRules", "offers", "menuItems", "suppliers"],
  OPERATIONAL: ["reservations", "reservationHistory", "stays", "folioCharges", "invoices", "payments", "refunds", "housekeepingTasks", "serviceRequests", "orders", "orderItems", "inventoryItems", "inventoryTransactions", "maintenanceTickets", "roomBlocks"],
  FULL: [] as string[],
} as const;
const FULL_TABLES = [
  ...BACKUP_SCOPES.CONFIGURATION,
  ...BACKUP_SCOPES.OPERATIONAL,
  "users", "staff", "shifts", "roomStatusHistory", "maintenanceUpdates", "notifications", "reviews", "tickets", "ticketUpdates", "auditLogs", "reportRuns",
];
const MAX_BACKUP_BYTES = 8 * 1024 * 1024;

export async function runBackup(scope: "FULL" | "OPERATIONAL" | "CONFIGURATION", trigger: "MANUAL" | "SCHEDULED", actor: AuthUser | null) {
  const retentionDays = await getSetting("backup_retention_days");
  const [job] = await db.insert(backups).values({ scope, trigger, status: "RUNNING", retentionDays, createdBy: actor?.id ?? null }).returning();
  try {
    const tables = scope === "FULL" ? FULL_TABLES : [...BACKUP_SCOPES[scope]];
    const payload: Record<string, unknown[]> = {};
    const counts: Record<string, number> = {};
    for (const name of tables) {
      const table = (schema as unknown as Record<string, typeof schema.users>)[name];
      let rows = (await db.select().from(table)) as Row[];
      if (name === "users") rows = rows.map(({ passwordHash: _p, verificationCode: _v, ...rest }) => rest); // never export secrets
      payload[name] = rows;
      counts[name] = rows.length;
    }
    const json = JSON.stringify({ version: 1, scope, createdAt: new Date().toISOString(), tables: payload });
    const size = Buffer.byteLength(json);
    if (size > MAX_BACKUP_BYTES) throw new Error(`Insufficient storage: backup is ${(size / 1048576).toFixed(1)} MB, quota is ${MAX_BACKUP_BYTES / 1048576} MB`);
    // Recovery check: the stored document must parse back with identical row counts.
    const verify = JSON.parse(json) as { tables: Record<string, unknown[]> };
    for (const [k, n] of Object.entries(counts)) if (verify.tables[k]?.length !== n) throw new Error(`Incomplete backup job: ${k} row count mismatch`);
    const [done] = await db
      .update(backups)
      .set({ status: "COMPLETED", payload: verify, tableCounts: counts, sizeBytes: size, completedAt: new Date() })
      .where(eq(backups.id, job.id))
      .returning({ id: backups.id, status: backups.status, sizeBytes: backups.sizeBytes, tableCounts: backups.tableCounts, completedAt: backups.completedAt });
    // Retention policy: remove expired backups but always keep the newest completed one.
    await db.execute(sql`delete from backups where id <> ${job.id} and created_at < now() - (retention_days || ' days')::interval`);
    await audit({ actor, action: "BACKUP_COMPLETED", entityType: "backup", entityId: job.id, newValue: { scope, trigger, size }, source: trigger === "SCHEDULED" ? "scheduler" : "api" });
    return done;
  } catch (err) {
    await db.update(backups).set({ status: "FAILED", error: (err as Error).message, completedAt: new Date() }).where(eq(backups.id, job.id));
    await audit({ actor, action: "BACKUP_FAILED", entityType: "backup", entityId: job.id, newValue: { error: (err as Error).message }, result: "FAILURE" });
    throw unprocessable((err as Error).message);
  }
}

systemRouter.get("/backups", ...requirePerm("system.manage"), async (_req, res) => {
  const rows = await db
    .select({ id: backups.id, scope: backups.scope, trigger: backups.trigger, status: backups.status, storageTarget: backups.storageTarget, tableCounts: backups.tableCounts, sizeBytes: backups.sizeBytes, error: backups.error, retentionDays: backups.retentionDays, createdAt: backups.createdAt, completedAt: backups.completedAt, by: users.fullName })
    .from(backups)
    .leftJoin(users, eq(users.id, backups.createdBy))
    .orderBy(desc(backups.createdAt))
    .limit(50);
  res.json({ items: rows, schedule: await getSetting("backup_schedule"), retentionDays: await getSetting("backup_retention_days") });
});

systemRouter.post("/backups", ...requirePerm("system.manage"), async (req, res) => {
  const { scope } = parseBody(z.object({ scope: z.enum(["FULL", "OPERATIONAL", "CONFIGURATION"]) }), req);
  res.status(201).json(await runBackup(scope, "MANUAL", me(req)));
});

systemRouter.get("/backups/:id/download", ...requirePerm("system.manage"), async (req, res) => {
  const [b] = await db.select().from(backups).where(eq(backups.id, Number(req.params.id)));
  if (!b || b.status !== "COMPLETED") throw notFound("Completed backup");
  await audit({ actor: me(req), action: "BACKUP_DOWNLOADED", entityType: "backup", entityId: b.id });
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", `attachment; filename="brass-key-${b.scope.toLowerCase()}-backup-${b.id}.json"`);
  res.send(JSON.stringify(b.payload, null, 2));
});
