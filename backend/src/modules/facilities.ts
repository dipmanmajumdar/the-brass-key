import { Router } from "express";
import { z } from "zod";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db/client.js";
import { housekeepingTasks, inventoryItems, inventoryTransactions, maintenanceTickets, maintenanceUpdates, rooms, suppliers, users } from "../db/schema.js";
import { hasPerm, me, requirePerm } from "../middleware/auth.js";
import { parseBody, parseQuery, zDate, zMoney, zPriority } from "../middleware/validate.js";
import { audit } from "../lib/audit.js";
import { code } from "../lib/codes.js";
import { today } from "../lib/dates.js";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../lib/errors.js";
import { round2 } from "../lib/money.js";
import { notify, notifyRoles } from "../lib/notify.js";
import { setRoomStatus } from "../lib/roomStatus.js";
import { availableStaff } from "./operations.js";

export const inventoryRouter = Router();
export const maintenanceRouter = Router();

/* ═════════════ Inventory (FR 1.19) ═════════════ */

const ITEM_CATEGORIES = ["HOUSEKEEPING", "FOOD", "TOILETRIES", "LINEN", "BEVERAGE", "OTHER"] as const;

inventoryRouter.get("/items", ...requirePerm("inventory.manage"), async (req, res) => {
  const q = parseQuery(z.object({ category: z.string().optional(), low: z.coerce.boolean().optional() }), req);
  const rows = await db
    .select({ i: inventoryItems, supplier: suppliers.name })
    .from(inventoryItems)
    .leftJoin(suppliers, eq(suppliers.id, inventoryItems.supplierId))
    .where(q.category ? eq(inventoryItems.category, q.category) : undefined)
    .orderBy(asc(inventoryItems.name));
  const items = rows.map((r) => ({ ...r.i, supplierName: r.supplier, lowStock: r.i.quantity <= r.i.reorderLevel }));
  res.json({ items: q.low ? items.filter((i) => i.lowStock) : items, categories: ITEM_CATEGORIES });
});

const itemSchema = z.object({
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,20}$/, "SKU: 3-20 letters, digits or dashes"),
  name: z.string().trim().min(2).max(80),
  category: z.enum(ITEM_CATEGORIES),
  unit: z.string().trim().min(1).max(20),
  reorderLevel: z.coerce.number().min(0),
  unitCost: zMoney,
  supplierId: z.coerce.number().int().positive().nullable().optional(),
  active: z.boolean().default(true),
});

inventoryRouter.post("/items", ...requirePerm("inventory.manage"), async (req, res) => {
  const body = parseBody(itemSchema, req);
  const [row] = await db.insert(inventoryItems).values({ ...body, quantity: 0 }).returning();
  await audit({ actor: me(req), action: "STOCK_ITEM_CREATED", entityType: "inventory_item", entityId: row.id, newValue: row });
  res.status(201).json(row);
});

inventoryRouter.patch("/items/:id", ...requirePerm("inventory.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const body = parseBody(itemSchema.partial(), req);
  const [old] = await db.select().from(inventoryItems).where(eq(inventoryItems.id, id));
  if (!old) throw notFound("Item");
  const [row] = await db.update(inventoryItems).set({ ...body, updatedAt: new Date() }).where(eq(inventoryItems.id, id)).returning();
  await audit({ actor: me(req), action: "STOCK_ITEM_UPDATED", entityType: "inventory_item", entityId: id, oldValue: old, newValue: row });
  res.json(row);
});

inventoryRouter.get("/suppliers", ...requirePerm("inventory.manage"), async (_req, res) => {
  res.json({ items: await db.select().from(suppliers).orderBy(asc(suppliers.name)) });
});

inventoryRouter.post("/suppliers", ...requirePerm("inventory.manage"), async (req, res) => {
  const body = parseBody(
    z.object({ name: z.string().trim().min(2).max(80), contactPerson: z.string().trim().max(80).default(""), phone: z.string().trim().max(20).default(""), email: z.union([z.email(), z.literal("")]).default("") }),
    req,
  );
  const [row] = await db.insert(suppliers).values(body).returning();
  await audit({ actor: me(req), action: "SUPPLIER_CREATED", entityType: "supplier", entityId: row.id, newValue: row });
  res.status(201).json(row);
});

inventoryRouter.get("/transactions", ...requirePerm("inventory.manage"), async (req, res) => {
  const q = parseQuery(z.object({ itemId: z.coerce.number().int().optional() }), req);
  const rows = await db
    .select({ t: inventoryTransactions, itemName: inventoryItems.name, unit: inventoryItems.unit, by: users.fullName })
    .from(inventoryTransactions)
    .innerJoin(inventoryItems, eq(inventoryItems.id, inventoryTransactions.itemId))
    .leftJoin(users, eq(users.id, inventoryTransactions.createdBy))
    .where(q.itemId ? eq(inventoryTransactions.itemId, q.itemId) : undefined)
    .orderBy(desc(inventoryTransactions.createdAt))
    .limit(200);
  res.json({ items: rows.map((r) => ({ ...r.t, itemName: r.itemName, unit: r.unit, createdByName: r.by })) });
});

inventoryRouter.post("/transactions", ...requirePerm("inventory.manage"), async (req, res) => {
  const body = parseBody(
    z.object({
      itemId: z.coerce.number().int().positive(),
      txnType: z.enum(["RECEIPT", "ISSUE", "ADJUSTMENT"]),
      quantity: z.coerce.number().finite().refine((v) => v !== 0, "Quantity cannot be zero"),
      unitCost: zMoney.optional(),
      reference: z.string().trim().max(40).optional().transform((v) => v || undefined),
      reason: z.string().trim().max(200).default(""),
      txnDate: zDate.default(today()),
    }),
    req,
  );
  if (body.txnType !== "ADJUSTMENT" && body.quantity < 0) throw badRequest("Quantity cannot be negative; use an adjustment to correct stock");
  if (body.txnDate > today()) throw badRequest("Transaction date cannot be in the future");
  if (body.txnType === "ADJUSTMENT" && !body.reason) throw badRequest("Adjustments need a reason");
  const result = await db.transaction(async (tx) => {
    const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, body.itemId)).for("update");
    if (!item || !item.active) throw notFound("Item");
    if (body.reference) {
      const [dup] = await tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.reference, body.reference));
      if (dup) throw conflict(`Duplicate transaction: reference ${body.reference} was already recorded`);
    }
    const delta = body.txnType === "ISSUE" ? -body.quantity : body.quantity;
    const balance = round2(item.quantity + delta);
    if (balance < 0) throw unprocessable(`Insufficient stock: only ${item.quantity} ${item.unit} of ${item.name} available`);
    const newCost =
      body.txnType === "RECEIPT" && body.unitCost != null && balance > 0
        ? round2((item.quantity * item.unitCost + body.quantity * body.unitCost) / balance)
        : item.unitCost;
    await tx.update(inventoryItems).set({ quantity: balance, unitCost: newCost, updatedAt: new Date() }).where(eq(inventoryItems.id, item.id));
    const [txn] = await tx
      .insert(inventoryTransactions)
      .values({ ...body, quantity: delta, unitCost: body.unitCost ?? null, reference: body.reference ?? null, balanceAfter: balance, createdBy: me(req).id })
      .returning();
    const low = balance <= item.reorderLevel && item.quantity > item.reorderLevel;
    if (low) {
      await notifyRoles(["MANAGER", "ADMIN"], { eventType: "LOW_STOCK", title: `Low stock: ${item.name}`, message: `${balance} ${item.unit} left (reorder level ${item.reorderLevel}).`, relatedType: "inventory_item", relatedId: String(item.id) }, tx);
    }
    await audit({ actor: me(req), action: `STOCK_${body.txnType}`, entityType: "inventory_item", entityId: item.id, oldValue: { quantity: item.quantity }, newValue: { quantity: balance } }, tx);
    return { transaction: txn, balance, lowStock: balance <= item.reorderLevel };
  });
  res.status(201).json(result);
});

/* ═════════════ Maintenance (FR 1.20) ═════════════ */

const technician = alias(users, "technician");
const reporter = alias(users, "reporter");

maintenanceRouter.get("/technicians", ...requirePerm("maintenance.report", "maintenance.manage"), async (_req, res) => {
  res.json({ items: await availableStaff(["MAINTENANCE"]) });
});

maintenanceRouter.get("/tickets", ...requirePerm("maintenance.report", "maintenance.manage"), async (req, res) => {
  const q = parseQuery(z.object({ status: z.string().optional() }), req);
  const rows = await db
    .select({ t: maintenanceTickets, roomNumber: rooms.number, techName: technician.fullName, reporterName: reporter.fullName })
    .from(maintenanceTickets)
    .leftJoin(rooms, eq(rooms.id, maintenanceTickets.roomId))
    .leftJoin(technician, eq(technician.id, maintenanceTickets.assignedTo))
    .leftJoin(reporter, eq(reporter.id, maintenanceTickets.reportedBy))
    .where(q.status ? inArray(maintenanceTickets.status, q.status.split(",")) : undefined)
    .orderBy(desc(maintenanceTickets.reportedAt))
    .limit(200);
  res.json({ items: rows.map((r) => ({ ...r.t, roomNumber: r.roomNumber, technicianName: r.techName, reporterName: r.reporterName })) });
});

maintenanceRouter.get("/tickets/:id", ...requirePerm("maintenance.report", "maintenance.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const [t] = await db.select().from(maintenanceTickets).where(eq(maintenanceTickets.id, id));
  if (!t) throw notFound("Ticket");
  const updates = await db
    .select({ u: maintenanceUpdates, actor: users.fullName })
    .from(maintenanceUpdates)
    .leftJoin(users, eq(users.id, maintenanceUpdates.actorId))
    .where(eq(maintenanceUpdates.ticketId, id))
    .orderBy(asc(maintenanceUpdates.createdAt));
  res.json({ ticket: t, updates: updates.map((u) => ({ ...u.u, actorName: u.actor })) });
});

maintenanceRouter.post("/tickets", ...requirePerm("maintenance.report"), async (req, res) => {
  const body = parseBody(
    z
      .object({
        roomId: z.coerce.number().int().positive().optional().nullable(),
        assetName: z.string().trim().max(80).default(""),
        issueType: z.enum(["ELECTRICAL", "PLUMBING", "HVAC", "FURNITURE", "APPLIANCE", "IT", "OTHER"]),
        description: z.string().trim().min(5, "Describe the issue").max(1000),
        priority: zPriority.default("NORMAL"),
        outOfService: z.boolean().default(false),
      })
      .refine((b) => b.roomId || b.assetName, { message: "Select a room or name the asset", path: ["roomId"] }),
    req,
  );
  let room: typeof rooms.$inferSelect | undefined;
  if (body.roomId) {
    [room] = await db.select().from(rooms).where(eq(rooms.id, body.roomId));
    if (!room) throw notFound("Room");
  }
  const dup = await db
    .select()
    .from(maintenanceTickets)
    .where(
      and(
        body.roomId ? eq(maintenanceTickets.roomId, body.roomId) : eq(maintenanceTickets.assetName, body.assetName),
        eq(maintenanceTickets.issueType, body.issueType),
        inArray(maintenanceTickets.status, ["OPEN", "ASSIGNED", "IN_PROGRESS"]),
      ),
    );
  if (dup.length) throw conflict(`Duplicate issue: ticket ${dup[0].code} is already open for this ${body.roomId ? "room" : "asset"}`);
  if (body.outOfService && room?.status === "OCCUPIED") throw unprocessable("An occupied room cannot be taken out of service. Move the guest first.");
  const ticket = await db.transaction(async (tx) => {
    const [row] = await tx.insert(maintenanceTickets).values({ ...body, roomId: body.roomId ?? null, code: code("MT", 6), reportedBy: me(req).id }).returning();
    await tx.insert(maintenanceUpdates).values({ ticketId: row.id, status: "OPEN", note: "Issue reported", actorId: me(req).id });
    if (body.outOfService && room) await setRoomStatus(tx, room.id, "OUT_OF_SERVICE", { reason: `Maintenance ${row.code}: ${body.issueType}`, actorId: me(req).id, force: room.status === "CLEANING" });
    await notifyRoles(["MAINTENANCE"], { eventType: "MAINTENANCE", title: `New ${body.priority.toLowerCase()} ticket ${row.code}`, message: `${room ? `Room ${room.number}` : body.assetName}: ${body.description}`, relatedType: "maintenance_ticket", relatedId: String(row.id) }, tx);
    await audit({ actor: me(req), action: "MAINTENANCE_REPORTED", entityType: "maintenance_ticket", entityId: row.id, newValue: row }, tx);
    return row;
  });
  res.status(201).json(ticket);
});

maintenanceRouter.post("/tickets/:id/assign", ...requirePerm("maintenance.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const { assignedTo } = parseBody(z.object({ assignedTo: z.uuid() }), req);
  const [t] = await db.select().from(maintenanceTickets).where(eq(maintenanceTickets.id, id));
  if (!t) throw notFound("Ticket");
  if (["RESOLVED", "CLOSED"].includes(t.status)) throw unprocessable("This ticket is already resolved");
  const techs = await availableStaff(["MAINTENANCE"]);
  const tech = techs.find((x) => x.id === assignedTo);
  if (!tech) throw badRequest("Select a maintenance technician");
  if (!tech.available) throw unprocessable(`Unavailable technician: ${tech.fullName} is not on duty today`);
  const row = await db.transaction(async (tx) => {
    const [u] = await tx.update(maintenanceTickets).set({ assignedTo, status: t.status === "OPEN" ? "ASSIGNED" : t.status, updatedAt: new Date() }).where(eq(maintenanceTickets.id, id)).returning();
    await tx.insert(maintenanceUpdates).values({ ticketId: id, status: u.status, note: `Assigned to ${tech.fullName}`, actorId: me(req).id });
    await notify({ userId: assignedTo, eventType: "MAINTENANCE", title: `Work order ${t.code} assigned to you`, message: t.description, relatedType: "maintenance_ticket", relatedId: String(id) }, tx);
    await audit({ actor: me(req), action: "MAINTENANCE_ASSIGNED", entityType: "maintenance_ticket", entityId: id, newValue: { assignedTo } }, tx);
    return u;
  });
  res.json(row);
});

maintenanceRouter.post("/tickets/:id/status", ...requirePerm("maintenance.report", "maintenance.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const body = parseBody(z.object({ status: z.enum(["IN_PROGRESS", "RESOLVED", "CLOSED"]), note: z.string().trim().max(500).default(""), resolution: z.string().trim().max(500).optional() }), req);
  const user = me(req);
  const [t] = await db.select().from(maintenanceTickets).where(eq(maintenanceTickets.id, id));
  if (!t) throw notFound("Ticket");
  const isManager = hasPerm(user, "maintenance.manage");
  if (!isManager && t.assignedTo !== user.id) throw forbidden("Only the assigned technician or a supervisor can update this ticket");
  const allowed: Record<string, string[]> = { OPEN: ["IN_PROGRESS"], ASSIGNED: ["IN_PROGRESS"], IN_PROGRESS: ["RESOLVED"], RESOLVED: ["CLOSED", "IN_PROGRESS"], CLOSED: [] };
  if (!allowed[t.status].includes(body.status)) throw unprocessable(`A ${t.status.toLowerCase().replace("_", " ")} ticket cannot move to ${body.status.toLowerCase().replace("_", " ")}`);
  if (body.status === "CLOSED" && !isManager) throw forbidden("Unauthorized closure: only a maintenance supervisor can close work orders");
  if (body.status === "RESOLVED" && !body.resolution) throw badRequest("Describe the repair before resolving");
  const row = await db.transaction(async (tx) => {
    const [u] = await tx
      .update(maintenanceTickets)
      .set({
        status: body.status,
        assignedTo: t.assignedTo ?? user.id,
        resolution: body.resolution ?? t.resolution,
        resolvedAt: body.status === "RESOLVED" ? new Date() : t.resolvedAt,
        closedAt: body.status === "CLOSED" ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(maintenanceTickets.id, id))
      .returning();
    await tx.insert(maintenanceUpdates).values({ ticketId: id, status: body.status, note: body.resolution ?? body.note, actorId: user.id });
    // Return the room to service through housekeeping once repaired.
    if (body.status === "RESOLVED" && t.roomId && t.outOfService) {
      const [room] = await tx.select().from(rooms).where(eq(rooms.id, t.roomId));
      if (room.status === "OUT_OF_SERVICE") {
        await setRoomStatus(tx, room.id, "CLEANING", { reason: `Repaired (${t.code}); needs cleaning`, actorId: user.id });
        await tx.insert(housekeepingTasks).values({ roomId: room.id, taskType: "CLEANING", priority: "HIGH", notes: `Post-repair clean after ${t.code}`, createdBy: user.id });
      }
    }
    if (body.status === "RESOLVED" && t.reportedBy) {
      await notify({ userId: t.reportedBy, eventType: "MAINTENANCE", title: `${t.code} resolved`, message: body.resolution ?? "The issue has been fixed." }, tx);
    }
    await audit({ actor: user, action: `MAINTENANCE_${body.status}`, entityType: "maintenance_ticket", entityId: id, oldValue: { status: t.status }, newValue: { status: body.status } }, tx);
    return u;
  });
  res.json(row);
});

