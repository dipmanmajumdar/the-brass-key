import { Router } from "express";
import { z } from "zod";
import { and, asc, desc, eq, gt, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { reviews, roomBlocks, roomStatusHistory, roomTypes, rooms, seasonalRates, users } from "../db/schema.js";
import { me, requirePerm } from "../middleware/auth.js";
import { parseBody, parseQuery, zDate, zMoney } from "../middleware/validate.js";
import { audit } from "../lib/audit.js";
import { today } from "../lib/dates.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { availableCount, nightlyRates, validateStayDates } from "../lib/pricing.js";
import { ROOM_STATUSES, TRANSITIONS, setRoomStatus } from "../lib/roomStatus.js";
import { sum } from "../lib/money.js";

export const roomsRouter = Router();

/* ───────────── Public catalogue & search (FR 1.4) ───────────── */

async function ratingSummary() {
  const rows = await db.execute<{ room_type_id: number; avg: string; n: number }>(sql`
    select r.room_type_id, avg(v.rating)::numeric(3,2) as avg, count(*)::int as n
    from reviews v join reservations r on r.id = v.reservation_id
    where v.status = 'APPROVED' group by r.room_type_id`);
  return new Map(rows.rows.map((r) => [Number(r.room_type_id), { average: Number(r.avg), count: r.n }]));
}

roomsRouter.get("/types", async (_req, res) => {
  const types = await db.select().from(roomTypes).where(eq(roomTypes.active, true)).orderBy(asc(roomTypes.baseRate));
  const ratings = await ratingSummary();
  res.json({ items: types.map((t) => ({ ...t, rating: ratings.get(t.id) ?? null })) });
});

roomsRouter.get("/types/:id", async (req, res) => {
  const id = Number(req.params.id);
  const [type] = await db.select().from(roomTypes).where(eq(roomTypes.id, id));
  if (!type) throw notFound("Room type");
  const seasons = await db
    .select()
    .from(seasonalRates)
    .where(and(eq(seasonalRates.roomTypeId, id), eq(seasonalRates.active, true), gte(seasonalRates.endDate, today())))
    .orderBy(asc(seasonalRates.startDate));
  const typeReviews = await db
    .select({ id: reviews.id, rating: reviews.rating, title: reviews.title, body: reviews.body, createdAt: reviews.createdAt, guest: users.fullName })
    .from(reviews)
    .innerJoin(users, eq(users.id, reviews.guestId))
    .where(and(eq(reviews.status, "APPROVED"), sql`${reviews.reservationId} in (select id from reservations where room_type_id = ${id})`))
    .orderBy(desc(reviews.createdAt))
    .limit(6);
  const [{ rooms: roomCount }] = await db
    .select({ rooms: sql<number>`count(*)::int` })
    .from(rooms)
    .where(and(eq(rooms.roomTypeId, id), eq(rooms.active, true)));
  res.json({
    ...type,
    seasons,
    roomCount,
    reviews: typeReviews.map((r) => ({ ...r, guest: r.guest.split(" ")[0] })),
    rating: (await ratingSummary()).get(id) ?? null,
  });
});

const searchSchema = z.object({
  checkIn: zDate,
  checkOut: zDate,
  adults: z.coerce.number().int().min(1).max(8).default(2),
  children: z.coerce.number().int().min(0).max(6).default(0),
  roomTypeId: z.coerce.number().int().optional(),
  minRate: z.coerce.number().min(0).optional(),
  maxRate: z.coerce.number().min(0).optional(),
  amenities: z.string().optional(), // comma-separated
});

roomsRouter.get("/availability", async (req, res) => {
  const q = parseQuery(searchSchema, req);
  const nights = await validateStayDates(q.checkIn, q.checkOut);
  const wanted = q.amenities ? q.amenities.split(",").map((a) => a.trim().toLowerCase()).filter(Boolean) : [];
  const types = await db.select().from(roomTypes).where(eq(roomTypes.active, true)).orderBy(asc(roomTypes.baseRate));
  const ratings = await ratingSummary();
  const results = [];
  for (const t of types) {
    if (q.roomTypeId && t.id !== q.roomTypeId) continue;
    const fits = t.capacity >= q.adults + q.children;
    const amenityMatch = wanted.every((w) => t.amenities.some((a) => a.toLowerCase().includes(w)));
    if (!amenityMatch) continue;
    const rates = await nightlyRates(t.id, q.checkIn, q.checkOut);
    const total = sum(rates.map((r) => r.rate));
    const avg = Math.round(total / nights);
    if (q.minRate != null && avg < q.minRate) continue;
    if (q.maxRate != null && avg > q.maxRate) continue;
    const available = await availableCount(t.id, q.checkIn, q.checkOut);
    results.push({
      ...t,
      rating: ratings.get(t.id) ?? null,
      nights,
      averageRate: avg,
      roomTotal: total,
      seasonal: rates.some((r) => r.label !== "Standard rate") ? rates.find((r) => r.label !== "Standard rate")!.label : null,
      available,
      fitsParty: fits,
      bookable: fits && available > 0,
    });
  }
  res.json({ checkIn: q.checkIn, checkOut: q.checkOut, nights, items: results });
});

/* ───────────── Room types & rates (FR 1.5) ───────────── */

const typeSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,12}$/, "Code: 2-12 letters/digits"),
  name: z.string().trim().min(3).max(60),
  tagline: z.string().trim().max(120).default(""),
  description: z.string().trim().max(2000).default(""),
  baseRate: zMoney.refine((v) => v >= 500, "Base rate must be at least ₹500"),
  capacity: z.coerce.number().int().min(1, "Capacity must be at least 1").max(10, "Capacity cannot exceed 10"),
  bedType: z.string().trim().min(2).max(40),
  sizeSqm: z.coerce.number().int().min(10).max(500),
  view: z.string().trim().max(60).default(""),
  amenities: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  images: z.array(z.url()).max(8).default([]),
  active: z.boolean().default(true),
});

roomsRouter.get("/types-admin", ...requirePerm("rooms.manage", "frontdesk.operate", "reservations.manage"), async (_req, res) => {
  const types = await db.select().from(roomTypes).orderBy(asc(roomTypes.baseRate));
  const counts = await db
    .select({ roomTypeId: rooms.roomTypeId, n: sql<number>`count(*)::int` })
    .from(rooms)
    .where(eq(rooms.active, true))
    .groupBy(rooms.roomTypeId);
  const seasons = await db.select().from(seasonalRates).orderBy(asc(seasonalRates.startDate));
  res.json({
    items: types.map((t) => ({
      ...t,
      roomCount: counts.find((c) => c.roomTypeId === t.id)?.n ?? 0,
      seasons: seasons.filter((s) => s.roomTypeId === t.id),
    })),
  });
});

roomsRouter.post("/types", ...requirePerm("rooms.manage"), async (req, res) => {
  const body = parseBody(typeSchema, req);
  const [row] = await db.insert(roomTypes).values(body).returning();
  await audit({ actor: me(req), action: "ROOM_TYPE_CREATED", entityType: "room_type", entityId: row.id, newValue: body });
  res.status(201).json(row);
});

roomsRouter.patch("/types/:id", ...requirePerm("rooms.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const body = parseBody(typeSchema.partial(), req);
  const [old] = await db.select().from(roomTypes).where(eq(roomTypes.id, id));
  if (!old) throw notFound("Room type");
  const [row] = await db.update(roomTypes).set({ ...body, updatedAt: new Date() }).where(eq(roomTypes.id, id)).returning();
  await audit({ actor: me(req), action: "ROOM_TYPE_UPDATED", entityType: "room_type", entityId: id, oldValue: old, newValue: row });
  res.json(row);
});

const seasonSchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    startDate: zDate,
    endDate: zDate,
    rate: zMoney.refine((v) => v >= 500, "Rate must be at least ₹500"),
    active: z.boolean().default(true),
  })
  .refine((s) => s.endDate >= s.startDate, { message: "End date must be on or after start date", path: ["endDate"] });

async function assertNoSeasonOverlap(roomTypeId: number, startDate: string, endDate: string, exceptId?: number) {
  const overlap = await db
    .select()
    .from(seasonalRates)
    .where(
      and(
        eq(seasonalRates.roomTypeId, roomTypeId),
        eq(seasonalRates.active, true),
        sql`${seasonalRates.startDate} <= ${endDate}`,
        sql`${seasonalRates.endDate} >= ${startDate}`,
        exceptId ? ne(seasonalRates.id, exceptId) : undefined,
      ),
    );
  if (overlap.length) throw conflict(`Overlaps the existing rate period "${overlap[0].name}" (${overlap[0].startDate} → ${overlap[0].endDate})`);
}

roomsRouter.post("/types/:id/seasons", ...requirePerm("rooms.manage"), async (req, res) => {
  const roomTypeId = Number(req.params.id);
  const body = parseBody(seasonSchema, req);
  const [type] = await db.select().from(roomTypes).where(eq(roomTypes.id, roomTypeId));
  if (!type) throw notFound("Room type");
  if (body.active) await assertNoSeasonOverlap(roomTypeId, body.startDate, body.endDate);
  const [row] = await db.insert(seasonalRates).values({ ...body, roomTypeId }).returning();
  await audit({ actor: me(req), action: "SEASONAL_RATE_CREATED", entityType: "seasonal_rate", entityId: row.id, newValue: row });
  res.status(201).json(row);
});

roomsRouter.patch("/seasons/:id", ...requirePerm("rooms.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const [old] = await db.select().from(seasonalRates).where(eq(seasonalRates.id, id));
  if (!old) throw notFound("Seasonal rate");
  const body = parseBody(
    z.object({ name: z.string().trim().min(2).max(60), startDate: zDate, endDate: zDate, rate: zMoney, active: z.boolean() }).partial(),
    req,
  );
  const next = { ...old, ...body };
  if (next.endDate < next.startDate) throw badRequest("End date must be on or after start date");
  if (next.active) await assertNoSeasonOverlap(old.roomTypeId, next.startDate, next.endDate, id);
  const [row] = await db.update(seasonalRates).set(body).where(eq(seasonalRates.id, id)).returning();
  await audit({ actor: me(req), action: "SEASONAL_RATE_UPDATED", entityType: "seasonal_rate", entityId: id, oldValue: old, newValue: row });
  res.json(row);
});

roomsRouter.delete("/seasons/:id", ...requirePerm("rooms.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const [row] = await db.delete(seasonalRates).where(eq(seasonalRates.id, id)).returning();
  if (!row) throw notFound("Seasonal rate");
  await audit({ actor: me(req), action: "SEASONAL_RATE_DELETED", entityType: "seasonal_rate", entityId: id, oldValue: row });
  res.json({ ok: true });
});

/* ───────────── Room records ───────────── */

roomsRouter.get("/", ...requirePerm("rooms.manage", "rooms.status", "frontdesk.operate", "housekeeping.manage", "housekeeping.work", "maintenance.report"), async (_req, res) => {
  const rows = await db
    .select({ room: rooms, typeName: roomTypes.name, typeCode: roomTypes.code })
    .from(rooms)
    .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
    .orderBy(asc(rooms.number));
  const blocks = await db
    .select()
    .from(roomBlocks)
    .where(and(eq(roomBlocks.active, true), gt(roomBlocks.endDate, today())));
  const occupancy = await db.execute<{ room_id: number; guest: string; check_out: string; code: string; status: string }>(sql`
    select r.room_id, u.full_name as guest, r.check_out, r.code, r.status
    from reservations r join users u on u.id = r.guest_id
    where r.room_id is not null and r.status in ('CONFIRMED','CHECKED_IN') and r.check_in <= ${today()} and r.check_out > ${today()}`);
  const occ = new Map(occupancy.rows.map((o) => [Number(o.room_id), o]));
  res.json({
    items: rows.map((r) => ({
      ...r.room,
      typeName: r.typeName,
      typeCode: r.typeCode,
      allowedTransitions: TRANSITIONS[r.room.status as keyof typeof TRANSITIONS] ?? [],
      blocks: blocks.filter((b) => b.roomId === r.room.id),
      current: occ.get(r.room.id) ?? null,
    })),
    statuses: ROOM_STATUSES,
  });
});

const roomSchema = z.object({
  number: z.string().trim().regex(/^[0-9A-Z-]{2,8}$/i, "Room number: 2-8 characters"),
  floor: z.coerce.number().int().min(0).max(80),
  roomTypeId: z.coerce.number().int().positive(),
  active: z.boolean().default(true),
  notes: z.string().trim().max(300).default(""),
});

roomsRouter.post("/", ...requirePerm("rooms.manage"), async (req, res) => {
  const body = parseBody(roomSchema, req);
  const [type] = await db.select().from(roomTypes).where(eq(roomTypes.id, body.roomTypeId));
  if (!type) throw badRequest("Unknown room type");
  const [dupe] = await db.select().from(rooms).where(eq(rooms.number, body.number));
  if (dupe) throw conflict(`Room ${body.number} already exists`);
  const [row] = await db.insert(rooms).values(body).returning();
  await audit({ actor: me(req), action: "ROOM_CREATED", entityType: "room", entityId: row.id, newValue: row });
  res.status(201).json(row);
});

roomsRouter.patch("/:id", ...requirePerm("rooms.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const body = parseBody(roomSchema.partial(), req);
  const [old] = await db.select().from(rooms).where(eq(rooms.id, id));
  if (!old) throw notFound("Room");
  if (body.number && body.number !== old.number) {
    const [dupe] = await db.select().from(rooms).where(eq(rooms.number, body.number));
    if (dupe) throw conflict(`Room ${body.number} already exists`);
  }
  if (body.active === false && old.status === "OCCUPIED") throw conflict("An occupied room cannot be deactivated");
  const [row] = await db.update(rooms).set({ ...body, updatedAt: new Date() }).where(eq(rooms.id, id)).returning();
  await audit({ actor: me(req), action: "ROOM_UPDATED", entityType: "room", entityId: id, oldValue: old, newValue: row });
  res.json(row);
});

/* ───────────── Room status (FR 1.16) ───────────── */

roomsRouter.post("/:id/status", ...requirePerm("rooms.status", "rooms.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const body = parseBody(z.object({ status: z.enum(ROOM_STATUSES), reason: z.string().trim().min(3, "Give a short reason").max(200) }), req);
  const [current] = await db.select().from(rooms).where(eq(rooms.id, id));
  if (!current) throw notFound("Room");
  if (current.status === "OCCUPIED" || body.status === "OCCUPIED") {
    throw conflict("Occupancy changes are made through check-in and check-out at the front desk");
  }
  const room = await db.transaction(async (tx) => {
    const r = await setRoomStatus(tx, id, body.status, { reason: body.reason, actorId: me(req).id });
    await audit({ actor: me(req), action: "ROOM_STATUS_CHANGED", entityType: "room", entityId: id, oldValue: current.status, newValue: body.status }, tx);
    return r;
  });
  res.json(room);
});

roomsRouter.get("/:id/history", ...requirePerm("rooms.status", "rooms.manage", "frontdesk.operate"), async (req, res) => {
  const id = Number(req.params.id);
  const rows = await db
    .select({ h: roomStatusHistory, by: users.fullName })
    .from(roomStatusHistory)
    .leftJoin(users, eq(users.id, roomStatusHistory.changedBy))
    .where(eq(roomStatusHistory.roomId, id))
    .orderBy(desc(roomStatusHistory.createdAt))
    .limit(50);
  res.json({ items: rows.map((r) => ({ ...r.h, changedByName: r.by })) });
});

/* ───────────── Room blocking (FR 1.6) ───────────── */

const blockSchema = z
  .object({
    roomId: z.coerce.number().int().positive(),
    blockType: z.enum(["MAINTENANCE", "HOUSEKEEPING", "VIP", "ADMINISTRATIVE"]),
    startDate: zDate,
    endDate: zDate,
    reason: z.string().trim().min(3, "Give a reason").max(200),
    notes: z.string().trim().max(500).default(""),
  })
  .refine((b) => b.endDate > b.startDate, { message: "End date must be after start date", path: ["endDate"] });

roomsRouter.get("/blocks/list", ...requirePerm("rooms.block", "rooms.manage"), async (_req, res) => {
  const rows = await db
    .select({ b: roomBlocks, number: rooms.number, by: users.fullName })
    .from(roomBlocks)
    .innerJoin(rooms, eq(rooms.id, roomBlocks.roomId))
    .leftJoin(users, eq(users.id, roomBlocks.createdBy))
    .orderBy(desc(roomBlocks.createdAt))
    .limit(100);
  res.json({ items: rows.map((r) => ({ ...r.b, roomNumber: r.number, createdByName: r.by })) });
});

roomsRouter.post("/blocks", ...requirePerm("rooms.block"), async (req, res) => {
  const body = parseBody(blockSchema, req);
  if (body.startDate < today()) throw badRequest("A block cannot start in the past");
  const [room] = await db.select().from(rooms).where(eq(rooms.id, body.roomId));
  if (!room) throw notFound("Room");
  const overlap = await db
    .select()
    .from(roomBlocks)
    .where(and(eq(roomBlocks.roomId, body.roomId), eq(roomBlocks.active, true), lt(roomBlocks.startDate, body.endDate), gt(roomBlocks.endDate, body.startDate)));
  if (overlap.length) throw conflict(`Room ${room.number} is already blocked ${overlap[0].startDate} → ${overlap[0].endDate}`);
  const clash = await db.execute<{ code: string }>(sql`
    select code from reservations where room_id = ${body.roomId} and status in ('CONFIRMED','CHECKED_IN')
    and check_in < ${body.endDate} and check_out > ${body.startDate} limit 1`);
  if (clash.rows.length) throw conflict(`Room ${room.number} is assigned to reservation ${clash.rows[0].code} in that period`);

  const block = await db.transaction(async (tx) => {
    const [row] = await tx.insert(roomBlocks).values({ ...body, createdBy: me(req).id }).returning();
    if (body.startDate === today() && ["VACANT", "INSPECTED"].includes(room.status)) {
      await setRoomStatus(tx, room.id, "BLOCKED", { reason: `Blocked: ${body.reason}`, actorId: me(req).id });
    }
    await audit({ actor: me(req), action: "ROOM_BLOCKED", entityType: "room_block", entityId: row.id, newValue: row }, tx);
    return row;
  });
  res.status(201).json(block);
});

roomsRouter.post("/blocks/:id/release", ...requirePerm("rooms.block"), async (req, res) => {
  const id = Number(req.params.id);
  const [block] = await db.select().from(roomBlocks).where(eq(roomBlocks.id, id));
  if (!block || !block.active) throw notFound("Active block");
  await db.transaction(async (tx) => {
    await tx.update(roomBlocks).set({ active: false, releasedAt: new Date() }).where(eq(roomBlocks.id, id));
    const [room] = await tx.select().from(rooms).where(eq(rooms.id, block.roomId));
    if (room.status === "BLOCKED") await setRoomStatus(tx, room.id, "VACANT", { reason: "Block released", actorId: me(req).id });
    await audit({ actor: me(req), action: "ROOM_BLOCK_RELEASED", entityType: "room_block", entityId: id }, tx);
  });
  res.json({ ok: true });
});

/** Rooms list for selects (lightweight). */
roomsRouter.get("/options/all", ...requirePerm("rooms.status", "frontdesk.operate", "housekeeping.manage", "maintenance.report", "restaurant.manage", "services.manage"), async (_req, res) => {
  const rows = await db
    .select({ id: rooms.id, number: rooms.number, status: rooms.status, typeName: roomTypes.name })
    .from(rooms)
    .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
    .where(inArray(rooms.active, [true]))
    .orderBy(asc(rooms.number));
  res.json({ items: rows });
});
