import { Router } from "express";
import { z } from "zod";
import { and, asc, desc, eq, inArray, lte, notInArray, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { db } from "../db/client.js";
import {
  folioCharges,
  housekeepingTasks,
  invoices,
  orders,
  payments,
  refunds,
  reservationHistory,
  reservations,
  roomTypes,
  rooms,
  stays,
  users,
} from "../db/schema.js";
import { me, requirePerm, type AuthUser } from "../middleware/auth.js";
import { parseBody, zMobile } from "../middleware/validate.js";
import { audit } from "../lib/audit.js";
import { buildInvoice, isLateCheckout, processPayment, syncInvoice } from "../lib/billing.js";
import { code, numericCode } from "../lib/codes.js";
import { today } from "../lib/dates.js";
import { badRequest, conflict, notFound, unprocessable } from "../lib/errors.js";
import { round2 } from "../lib/money.js";
import { notify, notifyRoles } from "../lib/notify.js";
import { freeRooms, validateStayDates } from "../lib/pricing.js";
import { READY_STATUSES, setRoomStatus, type RoomStatus } from "../lib/roomStatus.js";
import { getSetting } from "../lib/settings.js";
import { createReservation, paymentFields } from "./reservations.js";

export const frontdeskRouter = Router();

/* ───────────── Overview ───────────── */

frontdeskRouter.get("/overview", ...requirePerm("frontdesk.operate"), async (_req, res) => {
  const d = today();
  type Row = { r: typeof reservations.$inferSelect; guestName: string; guestMobile: string; typeName: string; roomNumber: string | null; roomStatus: string | null };
  const flat = (rows: Row[]) =>
    rows.map((x) => ({ ...x.r, guestName: x.guestName, guestMobile: x.guestMobile, typeName: x.typeName, roomNumber: x.roomNumber, roomStatus: x.roomStatus }));
  const arrivals = await db
    .select({ r: reservations, guestName: users.fullName, guestMobile: users.mobile, typeName: roomTypes.name, roomNumber: rooms.number, roomStatus: rooms.status })
    .from(reservations)
    .innerJoin(users, eq(users.id, reservations.guestId))
    .innerJoin(roomTypes, eq(roomTypes.id, reservations.roomTypeId))
    .leftJoin(rooms, eq(rooms.id, reservations.roomId))
    .where(and(eq(reservations.status, "CONFIRMED"), lte(reservations.checkIn, d)))
    .orderBy(asc(reservations.checkIn));
  const inHouse = await db
    .select({ r: reservations, guestName: users.fullName, guestMobile: users.mobile, typeName: roomTypes.name, roomNumber: rooms.number, roomStatus: rooms.status })
    .from(reservations)
    .innerJoin(users, eq(users.id, reservations.guestId))
    .innerJoin(roomTypes, eq(roomTypes.id, reservations.roomTypeId))
    .leftJoin(rooms, eq(rooms.id, reservations.roomId))
    .where(eq(reservations.status, "CHECKED_IN"))
    .orderBy(asc(reservations.checkOut));
  const stayRows = await db.select({ id: stays.id, reservationId: stays.reservationId }).from(stays).where(eq(stays.status, "ACTIVE"));
  const stayByRes = new Map(stayRows.map((s) => [s.reservationId, s.id]));
  const inHouseFlat = flat(inHouse).map((r) => ({ ...r, stayId: stayByRes.get(r.id) ?? null }));
  res.json({
    date: d,
    arrivals: flat(arrivals),
    departures: inHouseFlat.filter((r) => r.checkOut <= d),
    inHouse: inHouseFlat,
  });
});

/* ───────────── Check-in (FR 1.9) ───────────── */

const identitySchema = {
  idType: z.enum(["AADHAAR", "PASSPORT", "DRIVING_LICENCE", "VOTER_ID", "PAN"]).optional(),
  idNumber: z.string().trim().min(4).max(30).optional(),
};
const depositSchema = paymentFields.extend({ amount: z.coerce.number().positive() }).optional();

const checkInSchema = z.object({
  reservationId: z.uuid(),
  roomId: z.coerce.number().int().positive().optional(),
  ...identitySchema,
  deposit: depositSchema,
  remarks: z.string().trim().max(300).default(""),
});

async function performCheckIn(
  reservationId: string,
  input: { roomId?: number; idType?: string; idNumber?: string; deposit?: z.infer<typeof depositSchema>; remarks: string },
  actor: AuthUser,
) {
  const [r] = await db.select().from(reservations).where(eq(reservations.id, reservationId));
  if (!r) throw notFound("Reservation");
  const [existing] = await db.select().from(stays).where(eq(stays.reservationId, r.id));
  if (existing || r.status === "CHECKED_IN") throw conflict("This guest is already checked in");
  if (r.status !== "CONFIRMED") throw unprocessable(`A ${r.status.toLowerCase().replace("_", " ")} reservation cannot be checked in`);
  const d = today();
  if (r.checkIn > d) throw unprocessable(`Early arrival: this reservation starts on ${r.checkIn}. Modify the dates first.`);
  if (r.checkOut <= d) throw unprocessable("The reservation period has already ended");

  const [guest] = await db.select().from(users).where(eq(users.id, r.guestId));
  const idType = input.idType ?? guest.idType;
  const idNumber = input.idNumber ?? guest.idNumber;
  if (!idType || !idNumber) throw badRequest("Guest identity document is required for check-in");

  const roomId = input.roomId ?? r.roomId;
  if (!roomId) throw badRequest("Assign a room before check-in");
  const [room] = await db.select().from(rooms).where(eq(rooms.id, roomId));
  if (!room) throw notFound("Room");
  if (room.roomTypeId !== r.roomTypeId) throw unprocessable(`Room ${room.number} is not of the booked room type`);
  if (!READY_STATUSES.includes(room.status as RoomStatus)) {
    throw unprocessable(`Room ${room.number} is not ready (status: ${room.status.replace(/_/g, " ").toLowerCase()})`);
  }
  // Reserve-room check before any money moves.
  const free = await freeRooms(r.roomTypeId, d, r.checkOut, { excludeReservationId: r.id });
  if (!free.some((f) => f.id === roomId)) throw conflict(`Room ${room.number} is already assigned or blocked for this period`);

  const due = round2(r.depositRequired - r.depositPaid);
  if (due > 0 && (await getSetting("require_deposit_at_checkin"))) {
    if (!input.deposit) throw unprocessable(`An advance deposit of ₹${due.toLocaleString("en-IN")} is required before check-in`, { depositDue: due });
    if (input.deposit.amount + 0.001 < due) throw unprocessable(`Deposit must be at least ₹${due.toLocaleString("en-IN")}`);
  }
  if (input.deposit) {
    await processPayment({ ...input.deposit, purpose: "DEPOSIT", reservationId: r.id, guestId: r.guestId }, actor);
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${r.roomTypeId})`);
    const [dup] = await tx.select().from(stays).where(and(eq(stays.roomId, roomId), eq(stays.status, "ACTIVE")));
    if (dup) throw conflict(`Room ${room.number} is already occupied`);
    if (input.idType && input.idNumber) {
      await tx.update(users).set({ idType: input.idType, idNumber: input.idNumber.replace(/\s+/g, "").toUpperCase() }).where(eq(users.id, guest.id));
    }
    const [stay] = await tx
      .insert(stays)
      .values({
        reservationId: r.id,
        guestId: r.guestId,
        roomId,
        expectedCheckOut: r.checkOut,
        adults: r.adults,
        children: r.children,
        idVerified: `${idType.replace(/_/g, " ")} •• ${idNumber.slice(-4)}`,
        remarks: input.remarks,
        checkedInBy: actor.id,
      })
      .returning();
    await tx.update(reservations).set({ status: "CHECKED_IN", roomId, updatedAt: new Date() }).where(eq(reservations.id, r.id));
    await setRoomStatus(tx, roomId, "OCCUPIED", { reason: `Check-in ${r.code}`, actorId: actor.id, force: true });
    await tx.insert(reservationHistory).values({ reservationId: r.id, action: "CHECKED_IN", next: { roomId, stayId: stay.id }, actorId: actor.id });
    await notify(
      {
        userId: r.guestId,
        eventType: "CHECK_IN",
        title: `Welcome to The Brass Key`,
        message: `You are checked in to room ${room.number}. Check-out is on ${r.checkOut}. Request anything from your reservation page.`,
        relatedType: "reservation",
        relatedId: r.id,
      },
      tx,
    );
    await audit({ actor, action: "CHECK_IN", entityType: "stay", entityId: stay.id, newValue: { reservation: r.code, room: room.number } }, tx);
    return { stay, room: { id: room.id, number: room.number } };
  });
}

frontdeskRouter.post("/check-in", ...requirePerm("frontdesk.operate"), async (req, res) => {
  const body = parseBody(checkInSchema, req);
  res.status(201).json(await performCheckIn(body.reservationId, body, me(req)));
});

/* ───────────── Walk-in (FR 1.9) ───────────── */

const walkInSchema = z.object({
  guestId: z.uuid().optional(),
  newGuest: z
    .object({
      fullName: z.string().trim().min(2).max(80),
      email: z.email().transform((e) => e.toLowerCase()),
      mobile: zMobile,
      address: z.string().trim().max(200).default(""),
    })
    .optional(),
  roomTypeId: z.coerce.number().int().positive(),
  roomId: z.coerce.number().int().positive(),
  checkOut: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  adults: z.coerce.number().int().min(1).max(8),
  children: z.coerce.number().int().min(0).max(6).default(0),
  idType: identitySchema.idType.unwrap(),
  idNumber: z.string().trim().min(4).max(30),
  deposit: depositSchema,
  specialRequests: z.string().trim().max(500).default(""),
});

frontdeskRouter.post("/walk-in", ...requirePerm("frontdesk.operate"), async (req, res) => {
  const body = parseBody(walkInSchema, req);
  const actor = me(req);
  const checkIn = today();
  await validateStayDates(checkIn, body.checkOut);
  const [room] = await db.select().from(rooms).where(eq(rooms.id, body.roomId));
  if (!room || room.roomTypeId !== body.roomTypeId) throw badRequest("Select a room of the chosen room type");
  if (!READY_STATUSES.includes(room.status as RoomStatus)) throw unprocessable(`Room ${room.number} is not ready`);
  const free = await freeRooms(body.roomTypeId, checkIn, body.checkOut);
  if (!free.some((f) => f.id === room.id)) throw conflict(`Room ${room.number} is not free for these dates`);

  let guestId = body.guestId;
  let temporaryPassword: string | undefined;
  if (!guestId) {
    if (!body.newGuest) throw badRequest("Select an existing guest or enter new guest details");
    const clash = await db.select().from(users).where(sql`${users.email} = ${body.newGuest.email} or ${users.mobile} = ${body.newGuest.mobile}`);
    if (clash.length) throw conflict("A guest with this email or mobile already exists. Search for them instead.");
    temporaryPassword = `Brass${numericCode(4)}key`;
    const [g] = await db
      .insert(users)
      .values({
        ...body.newGuest,
        passwordHash: await bcrypt.hash(temporaryPassword, 10),
        roleKey: "GUEST",
        idType: body.idType,
        idNumber: body.idNumber.toUpperCase(),
        preferences: { emailNotifications: true, smsNotifications: false, marketing: false, preferredChannel: "IN_APP" },
      })
      .returning();
    guestId = g.id;
    await audit({ actor, action: "GUEST_CREATED", entityType: "user", entityId: g.id, newValue: { walkIn: true } });
  }
  const reservation = await db.transaction((tx) =>
    createReservation(
      tx,
      {
        guestId: guestId!,
        roomTypeId: body.roomTypeId,
        roomId: body.roomId,
        checkIn,
        checkOut: body.checkOut,
        adults: body.adults,
        children: body.children,
        ratePlan: "FLEXIBLE",
        offerCode: null,
        specialRequests: body.specialRequests,
        depositPreference: "PAY_AT_HOTEL",
        source: "WALK_IN",
      },
      actor,
    ),
  );
  try {
    const result = await performCheckIn(reservation.id, { roomId: body.roomId, idType: body.idType, idNumber: body.idNumber, deposit: body.deposit, remarks: "Walk-in" }, actor);
    res.status(201).json({ ...result, reservation, temporaryPassword });
  } catch (err) {
    // Roll the provisional walk-in reservation back so it does not hold inventory.
    await db.update(reservations).set({ status: "CANCELLED", cancellationReason: "Walk-in check-in not completed", cancelledAt: new Date() }).where(eq(reservations.id, reservation.id));
    throw err;
  }
});

/* ───────────── Stays & folio (FR 1.12) ───────────── */

frontdeskRouter.get("/stays/:id", ...requirePerm("frontdesk.operate", "billing.manage"), async (req, res) => {
  const id = String(req.params.id);
  const [stay] = await db.select().from(stays).where(eq(stays.id, id));
  if (!stay) throw notFound("Stay");
  const [r] = await db.select().from(reservations).where(eq(reservations.id, stay.reservationId));
  const [guest] = await db.select({ id: users.id, fullName: users.fullName, email: users.email, mobile: users.mobile }).from(users).where(eq(users.id, stay.guestId));
  const [room] = await db.select().from(rooms).where(eq(rooms.id, stay.roomId));
  const [type] = await db.select().from(roomTypes).where(eq(roomTypes.id, r.roomTypeId));
  const folio = await db.select().from(folioCharges).where(eq(folioCharges.stayId, id)).orderBy(asc(folioCharges.createdAt));
  const openOrders = await db
    .select()
    .from(orders)
    .where(and(eq(orders.stayId, id), notInArray(orders.status, ["SERVED", "CANCELLED"])));
  let [invoice] = await db.select().from(invoices).where(eq(invoices.stayId, id));
  if (stay.status === "ACTIVE") {
    invoice = (await db.transaction((tx) => buildInvoice(tx, id, { departNow: true, applyLateCheckout: false })))!;
  }
  const pays = await db.select().from(payments).where(eq(payments.reservationId, r.id)).orderBy(desc(payments.createdAt));
  res.json({
    stay,
    reservation: r,
    guest,
    room,
    roomType: { id: type.id, name: type.name },
    folio,
    openOrders,
    invoice,
    payments: pays,
    lateCheckout: stay.status === "ACTIVE" ? await isLateCheckout(stay.expectedCheckOut) : false,
  });
});

const chargeSchema = z.object({
  category: z.enum(["FOOD", "SERVICE", "EXTRA", "ADJUSTMENT"]),
  description: z.string().trim().min(2).max(120),
  quantity: z.coerce.number().int().min(1).max(100).default(1),
  unitPrice: z.coerce.number().finite().min(-100000).max(100000),
});

frontdeskRouter.post("/stays/:id/charges", ...requirePerm("billing.manage"), async (req, res) => {
  const id = String(req.params.id);
  const body = parseBody(chargeSchema, req);
  if (body.category !== "ADJUSTMENT" && body.unitPrice <= 0) throw badRequest("Charges must have a positive price");
  if (body.category === "ADJUSTMENT" && body.unitPrice === 0) throw badRequest("Adjustment cannot be zero");
  const [stay] = await db.select().from(stays).where(eq(stays.id, id));
  if (!stay) throw notFound("Stay");
  if (stay.status !== "ACTIVE") throw unprocessable("Charges can only be posted to an active stay");
  const [row] = await db
    .insert(folioCharges)
    .values({ stayId: id, ...body, amount: round2(body.unitPrice * body.quantity), sourceType: "MANUAL", sourceId: code("M", 10), postedBy: me(req).id })
    .returning();
  await audit({ actor: me(req), action: "CHARGE_POSTED", entityType: "folio_charge", entityId: row.id, newValue: row });
  res.status(201).json(row);
});

frontdeskRouter.post("/charges/:id/void", ...requirePerm("billing.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const [charge] = await db.select().from(folioCharges).where(eq(folioCharges.id, id));
  if (!charge || charge.voided) throw notFound("Charge");
  const [stay] = await db.select().from(stays).where(eq(stays.id, charge.stayId));
  if (stay.status !== "ACTIVE") throw unprocessable("Charges on a closed stay cannot be changed");
  await db.update(folioCharges).set({ voided: true }).where(eq(folioCharges.id, id));
  await audit({ actor: me(req), action: "CHARGE_VOIDED", entityType: "folio_charge", entityId: id, oldValue: charge });
  res.json({ ok: true });
});

/* ───────────── Check-out (FR 1.11) ───────────── */

const checkOutSchema = z.object({
  applyLateCheckout: z.boolean().optional(),
  payment: paymentFields.optional(),
  remarks: z.string().trim().max(300).default(""),
});

frontdeskRouter.post("/stays/:id/check-out", ...requirePerm("frontdesk.operate"), async (req, res) => {
  const id = String(req.params.id);
  const actor = me(req);
  const body = parseBody(checkOutSchema, req);
  const [stay] = await db.select().from(stays).where(eq(stays.id, id));
  if (!stay) throw notFound("Stay");
  if (stay.status !== "ACTIVE") throw conflict("This stay has already been checked out");
  const open = await db.select().from(orders).where(and(eq(orders.stayId, id), notInArray(orders.status, ["SERVED", "CANCELLED"])));
  if (open.length) throw unprocessable(`Open charges: ${open.length} restaurant order(s) are not yet served or closed`);

  const late = body.applyLateCheckout ?? (await isLateCheckout(stay.expectedCheckOut));
  // Draft with the exact final figures, to determine the balance due.
  const draft = await db.transaction((tx) => buildInvoice(tx, id, { departNow: true, applyLateCheckout: late }));
  const balance = draft!.balance;
  if (balance > 0.009) {
    if (!body.payment) throw unprocessable(`Unpaid balance of ₹${balance.toLocaleString("en-IN")} must be settled before check-out`, { invoice: draft });
    await processPayment({ ...body.payment, amount: balance, purpose: "INVOICE", reservationId: stay.reservationId, invoiceId: draft!.id, guestId: stay.guestId }, actor);
  }

  const result = await db.transaction(async (tx) => {
    const invoice = await buildInvoice(tx, id, { issue: true, departNow: true, applyLateCheckout: late });
    if (invoice!.balance > 0.009) throw unprocessable("Payment confirmation missing for the outstanding balance");
    const [r] = await tx.select().from(reservations).where(eq(reservations.id, stay.reservationId));
    const [room] = await tx.select().from(rooms).where(eq(rooms.id, stay.roomId));
    await tx.update(stays).set({ status: "COMPLETED", checkOutAt: new Date(), checkedOutBy: actor.id, remarks: [stay.remarks, body.remarks].filter(Boolean).join(" | ") }).where(eq(stays.id, id));
    await tx.update(reservations).set({ status: "CHECKED_OUT", updatedAt: new Date() }).where(eq(reservations.id, r.id));
    await setRoomStatus(tx, stay.roomId, "CLEANING", { reason: `Check-out ${r.code}`, actorId: actor.id });
    await tx.insert(housekeepingTasks).values({
      roomId: stay.roomId,
      taskType: "CLEANING",
      priority: "HIGH",
      dueAt: new Date(Date.now() + 2 * 3_600_000),
      notes: `Departure clean after ${r.code}`,
      createdBy: actor.id,
    });
    await notifyRoles(["HOUSEKEEPING"], { eventType: "HOUSEKEEPING_TASK", title: `Room ${room.number} needs cleaning`, message: `Guest departed (${r.code}). Departure clean due in 2 hours.` }, tx);
    // Overpayment (e.g. early departure) → refund request.
    if (invoice!.balance < -0.009) {
      const [lastPay] = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.reservationId, r.id), eq(payments.status, "SUCCESS")))
        .orderBy(desc(payments.amount))
        .limit(1);
      if (lastPay) {
        await tx.insert(refunds).values({
          reference: code("RF", 8),
          paymentId: lastPay.id,
          reservationId: r.id,
          amount: Math.min(lastPay.amount, round2(-invoice!.balance)),
          refundType: "OVERPAYMENT",
          reason: "Credit balance at check-out",
          requestedBy: actor.id,
        });
      }
    }
    await tx.insert(reservationHistory).values({ reservationId: r.id, action: "CHECKED_OUT", next: { invoice: invoice!.number }, actorId: actor.id });
    await notify(
      {
        userId: stay.guestId,
        eventType: "CHECK_OUT",
        title: "Thank you for staying with us",
        message: `Invoice ${invoice!.number} for ₹${invoice!.total.toLocaleString("en-IN")} is in your account. We would love your review.`,
        relatedType: "reservation",
        relatedId: r.id,
      },
      tx,
    );
    await audit({ actor, action: "CHECK_OUT", entityType: "stay", entityId: id, newValue: { invoice: invoice!.number, total: invoice!.total } }, tx);
    return { invoice: await syncInvoice(r.id, tx) };
  });
  res.json(result);
});

/** Active stays for selects (orders, service requests). */
frontdeskRouter.get("/stays", ...requirePerm("frontdesk.operate", "restaurant.manage", "services.manage", "billing.manage"), async (_req, res) => {
  const rows = await db
    .select({ id: stays.id, roomId: stays.roomId, roomNumber: rooms.number, guestId: stays.guestId, guestName: users.fullName, checkInAt: stays.checkInAt, expectedCheckOut: stays.expectedCheckOut })
    .from(stays)
    .innerJoin(rooms, eq(rooms.id, stays.roomId))
    .innerJoin(users, eq(users.id, stays.guestId))
    .where(inArray(stays.status, ["ACTIVE"]))
    .orderBy(asc(rooms.number));
  res.json({ items: rows });
});
