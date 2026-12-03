import { Router } from "express";
import { z } from "zod";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/client.js";
import { folioCharges, menuItems, orderItems, orders, reservations, rooms, stays, users } from "../db/schema.js";
import { me, requireAuth, requirePerm, type AuthUser } from "../middleware/auth.js";
import { parseBody, parseQuery, zMoney } from "../middleware/validate.js";
import { audit } from "../lib/audit.js";
import { processPayment } from "../lib/billing.js";
import { code } from "../lib/codes.js";
import { today } from "../lib/dates.js";
import { badRequest, conflict, notFound, unprocessable } from "../lib/errors.js";
import { round2, sum } from "../lib/money.js";
import { notifyRoles } from "../lib/notify.js";
import { activeRules, categoryTaxLines } from "../lib/pricing.js";
import { paymentFields } from "./reservations.js";

export const restaurantRouter = Router();

const CATEGORIES = ["BREAKFAST", "STARTERS", "MAINS", "DESSERTS", "BEVERAGES"] as const;

/* ───────────── Menu ───────────── */

restaurantRouter.get("/menu", async (req, res) => {
  const all = req.query.all === "1";
  const rows = await db
    .select()
    .from(menuItems)
    .where(all ? undefined : eq(menuItems.available, true))
    .orderBy(asc(menuItems.category), asc(menuItems.name));
  res.json({ items: rows, categories: CATEGORIES });
});

const menuSchema = z.object({
  name: z.string().trim().min(2).max(80),
  category: z.enum(CATEGORIES),
  description: z.string().trim().max(300).default(""),
  price: zMoney.refine((v) => v > 0, "Price must be greater than zero"),
  vegetarian: z.boolean().default(false),
  available: z.boolean().default(true),
});

restaurantRouter.post("/menu", ...requirePerm("restaurant.manage"), async (req, res) => {
  const body = parseBody(menuSchema, req);
  const [row] = await db.insert(menuItems).values(body).returning();
  await audit({ actor: me(req), action: "MENU_ITEM_CREATED", entityType: "menu_item", entityId: row.id, newValue: row });
  res.status(201).json(row);
});

restaurantRouter.patch("/menu/:id", ...requirePerm("restaurant.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const body = parseBody(menuSchema.partial(), req);
  const [old] = await db.select().from(menuItems).where(eq(menuItems.id, id));
  if (!old) throw notFound("Menu item");
  const [row] = await db.update(menuItems).set({ ...body, updatedAt: new Date() }).where(eq(menuItems.id, id)).returning();
  await audit({ actor: me(req), action: "MENU_ITEM_UPDATED", entityType: "menu_item", entityId: id, oldValue: old, newValue: row });
  res.json(row);
});

/* ───────────── Orders (FR 1.18) ───────────── */

const itemsSchema = z
  .array(
    z.object({
      menuItemId: z.coerce.number().int().positive(),
      quantity: z.coerce.number().int().min(1, "Quantity must be at least 1").max(50),
      unitPrice: z.coerce.number().optional(), // price the client displayed, used for mismatch detection
    }),
  )
  .min(1, "Add at least one item");

async function createOrder(
  input: {
    orderType: "DINE_IN" | "ROOM_SERVICE";
    tableNumber?: string | null;
    stayId?: string | null;
    guestName?: string;
    billing: "ROOM_CHARGE" | "DIRECT";
    items: z.infer<typeof itemsSchema>;
    notes: string;
  },
  actor: AuthUser,
) {
  if (input.orderType === "DINE_IN" && !input.tableNumber) throw badRequest("Enter the table number");
  if ((input.orderType === "ROOM_SERVICE" || input.billing === "ROOM_CHARGE") && !input.stayId)
    throw badRequest("Select the in-house guest/room for this order");
  let roomId: number | null = null;
  let guestName = input.guestName ?? "";
  if (input.stayId) {
    const [stay] = await db
      .select({ s: stays, name: users.fullName })
      .from(stays)
      .innerJoin(users, eq(users.id, stays.guestId))
      .where(eq(stays.id, input.stayId));
    if (!stay || stay.s.status !== "ACTIVE") throw unprocessable("Invalid room/stay: the guest is not checked in");
    roomId = stay.s.roomId;
    guestName = stay.name;
  }
  const ids = [...new Set(input.items.map((i) => i.menuItemId))];
  const menu = await db.select().from(menuItems).where(inArray(menuItems.id, ids));
  const lines = input.items.map((i) => {
    const m = menu.find((x) => x.id === i.menuItemId);
    if (!m) throw badRequest(`Invalid item #${i.menuItemId}`);
    if (!m.available) throw unprocessable(`${m.name} is currently unavailable`);
    if (i.unitPrice != null && Math.abs(i.unitPrice - m.price) > 0.001)
      throw conflict(`Price mismatch for ${m.name}: menu price is now ₹${m.price}. Refresh the menu.`);
    return { menuItemId: m.id, name: m.name, quantity: i.quantity, unitPrice: m.price, amount: round2(m.price * i.quantity) };
  });
  const subtotal = sum(lines.map((l) => l.amount));
  const taxTotal = sum(categoryTaxLines("FOOD", subtotal, await activeRules(today())).map((t) => t.amount));
  return db.transaction(async (tx) => {
    const [order] = await tx
      .insert(orders)
      .values({
        code: code("OR", 6),
        orderType: input.orderType,
        tableNumber: input.tableNumber ?? null,
        stayId: input.stayId ?? null,
        roomId,
        guestName,
        subtotal,
        taxTotal,
        total: round2(subtotal + taxTotal),
        billing: input.billing,
        notes: input.notes,
        createdBy: actor.id,
      })
      .returning();
    await tx.insert(orderItems).values(lines.map((l) => ({ ...l, orderId: order.id })));
    await audit({ actor, action: "ORDER_CREATED", entityType: "order", entityId: order.id, newValue: { code: order.code, total: order.total } }, tx);
    return order;
  });
}

const orderSchema = z.object({
  orderType: z.enum(["DINE_IN", "ROOM_SERVICE"]),
  tableNumber: z.string().trim().max(10).optional().nullable(),
  stayId: z.uuid().optional().nullable(),
  guestName: z.string().trim().max(80).optional(),
  billing: z.enum(["ROOM_CHARGE", "DIRECT"]),
  items: itemsSchema,
  notes: z.string().trim().max(300).default(""),
});

restaurantRouter.post("/orders", ...requirePerm("restaurant.manage"), async (req, res) => {
  res.status(201).json(await createOrder(parseBody(orderSchema, req), me(req)));
});

/** In-room dining ordered by the guest from their reservation page. */
restaurantRouter.post("/orders/mine", requireAuth, async (req, res) => {
  const body = parseBody(z.object({ reservationId: z.uuid(), items: itemsSchema, notes: z.string().trim().max(300).default("") }), req);
  const [r] = await db.select().from(reservations).where(eq(reservations.id, body.reservationId));
  if (!r || r.guestId !== me(req).id) throw notFound("Reservation");
  const [stay] = await db.select().from(stays).where(and(eq(stays.reservationId, r.id), eq(stays.status, "ACTIVE")));
  if (!stay) throw unprocessable("In-room dining is available once you are checked in");
  const order = await createOrder({ orderType: "ROOM_SERVICE", stayId: stay.id, billing: "ROOM_CHARGE", items: body.items, notes: body.notes }, me(req));
  const [room] = await db.select().from(rooms).where(eq(rooms.id, stay.roomId));
  await notifyRoles(["RESTAURANT"], { eventType: "ROOM_SERVICE_ORDER", title: `Room service — room ${room.number}`, message: `Order ${order.code}, ₹${order.total}`, relatedType: "order", relatedId: String(order.id) });
  res.status(201).json(order);
});

restaurantRouter.get("/orders/mine", requireAuth, async (req, res) => {
  const myStays = await db.select({ id: stays.id }).from(stays).where(eq(stays.guestId, me(req).id));
  if (!myStays.length) return res.json({ items: [] });
  const rows = await db.select().from(orders).where(inArray(orders.stayId, myStays.map((s) => s.id))).orderBy(desc(orders.createdAt));
  const items = await db.select().from(orderItems).where(inArray(orderItems.orderId, rows.map((r) => r.id).concat(0)));
  res.json({ items: rows.map((o) => ({ ...o, items: items.filter((i) => i.orderId === o.id) })) });
});

restaurantRouter.get("/orders", ...requirePerm("restaurant.manage"), async (req, res) => {
  const q = parseQuery(z.object({ status: z.string().optional() }), req);
  const rows = await db
    .select({ o: orders, roomNumber: rooms.number })
    .from(orders)
    .leftJoin(rooms, eq(rooms.id, orders.roomId))
    .where(q.status ? inArray(orders.status, q.status.split(",")) : undefined)
    .orderBy(desc(orders.createdAt))
    .limit(150);
  const items = rows.length ? await db.select().from(orderItems).where(inArray(orderItems.orderId, rows.map((r) => r.o.id))) : [];
  res.json({ items: rows.map((r) => ({ ...r.o, roomNumber: r.roomNumber, items: items.filter((i) => i.orderId === r.o.id) })) });
});

const FLOW: Record<string, string[]> = {
  PLACED: ["PREPARING", "CANCELLED"],
  PREPARING: ["READY", "CANCELLED"],
  READY: ["SERVED", "CANCELLED"],
  SERVED: [],
  CANCELLED: [],
};

restaurantRouter.post("/orders/:id/status", ...requirePerm("restaurant.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const { status } = parseBody(z.object({ status: z.enum(["PREPARING", "READY", "SERVED", "CANCELLED"]) }), req);
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  if (!order) throw notFound("Order");
  if (!FLOW[order.status].includes(status)) throw unprocessable(`An order that is ${order.status.toLowerCase()} cannot become ${status.toLowerCase()}`);
  if (status === "CANCELLED" && order.paymentStatus === "PAID") throw unprocessable("Paid orders must be refunded before cancelling");
  const row = await db.transaction(async (tx) => {
    let paymentStatus = order.paymentStatus;
    if (status === "SERVED" && order.billing === "ROOM_CHARGE") {
      const [stay] = await tx.select().from(stays).where(eq(stays.id, order.stayId!));
      if (!stay || stay.status !== "ACTIVE") throw unprocessable("Guest has checked out; settle this order directly");
      await tx.insert(folioCharges).values({
        stayId: stay.id,
        category: "FOOD",
        description: `${order.orderType === "ROOM_SERVICE" ? "In-room dining" : "Restaurant"} — ${order.code}`,
        quantity: 1,
        unitPrice: order.subtotal,
        amount: order.subtotal,
        sourceType: "ORDER",
        sourceId: String(order.id),
        postedBy: me(req).id,
      });
      paymentStatus = "POSTED_TO_ROOM";
    }
    const [updated] = await tx.update(orders).set({ status, paymentStatus, updatedAt: new Date() }).where(eq(orders.id, id)).returning();
    await audit({ actor: me(req), action: "ORDER_STATUS", entityType: "order", entityId: id, oldValue: order.status, newValue: status }, tx);
    return updated;
  });
  res.json(row);
});

restaurantRouter.post("/orders/:id/pay", ...requirePerm("restaurant.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const body = parseBody(paymentFields, req);
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  if (!order) throw notFound("Order");
  if (order.billing !== "DIRECT") throw unprocessable("This order is charged to the guest's room");
  if (order.paymentStatus === "PAID") throw conflict("This order is already paid");
  if (order.status === "CANCELLED") throw unprocessable("Cancelled orders cannot be paid");
  const payment = await processPayment({ ...body, amount: order.total, purpose: "ORDER", orderId: order.id }, me(req));
  res.status(201).json({ payment });
});
