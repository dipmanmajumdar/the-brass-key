import { Router } from "express";
import { z } from "zod";
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import { db, type Tx } from "../db/client.js";
import {
  invoices,
  offers,
  payments,
  refunds,
  reservationHistory,
  reservations,
  reviews,
  roomTypes,
  rooms,
  stays,
  users,
} from "../db/schema.js";
import { hasPerm, isStaff, me, optionalAuth, requireAuth, requirePerm, type AuthUser } from "../middleware/auth.js";
import { parseBody, parseQuery, zDate, zPage } from "../middleware/validate.js";
import { audit } from "../lib/audit.js";
import { code } from "../lib/codes.js";
import { today } from "../lib/dates.js";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../lib/errors.js";
import { round2 } from "../lib/money.js";
import { notify } from "../lib/notify.js";
import { availableCount, freeRooms, quote, validateStayDates } from "../lib/pricing.js";
import { setRoomStatus } from "../lib/roomStatus.js";
import { getSetting } from "../lib/settings.js";
import { processPayment, reservationLedger } from "../lib/billing.js";

export const reservationsRouter = Router();

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const stayFields = {
  roomTypeId: z.coerce.number().int().positive("Select a room type"),
  checkIn: zDate,
  checkOut: zDate,
  adults: z.coerce.number().int().min(1, "At least one adult").max(8),
  children: z.coerce.number().int().min(0).max(6).default(0),
  ratePlan: z.enum(["FLEXIBLE", "NON_REFUNDABLE"]).default("FLEXIBLE"),
  offerCode: z.string().trim().max(30).optional().nullable().transform((v) => (v ? v.toUpperCase() : null)),
};

export const paymentFields = z.object({
  method: z.enum(["CARD", "UPI", "NET_BANKING", "CASH"]),
  cardNumber: z.string().optional(),
  cardExpiry: z.string().optional(),
  cardName: z.string().optional(),
  upiId: z.string().optional(),
  bank: z.string().optional(),
  idempotencyKey: z.string().max(80).optional(),
});

/** Loads a reservation and checks the caller may see it. */
async function loadForUser(id: string, user: AuthUser) {
  const [row] = await db.select().from(reservations).where(or(eq(reservations.id, isUuid(id) ? id : "00000000-0000-0000-0000-000000000000"), eq(reservations.code, id.toUpperCase())));
  if (!row) throw notFound("Reservation");
  if (row.guestId !== user.id && !hasPerm(user, "reservations.read", "reservations.manage", "frontdesk.operate", "billing.manage"))
    throw forbidden("You can only access your own reservations");
  return row;
}
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

async function writeHistory(
  tx: Tx,
  reservationId: string,
  action: string,
  actor: AuthUser,
  opts: { previous?: unknown; next?: unknown; reason?: string } = {},
) {
  await tx.insert(reservationHistory).values({
    reservationId,
    action,
    previous: opts.previous ?? null,
    next: opts.next ?? null,
    reason: opts.reason ?? "",
    actorId: actor.id,
  });
}

const snapshot = (r: typeof reservations.$inferSelect) => ({
  roomTypeId: r.roomTypeId,
  roomId: r.roomId,
  checkIn: r.checkIn,
  checkOut: r.checkOut,
  adults: r.adults,
  children: r.children,
  ratePlan: r.ratePlan,
  grandTotal: r.grandTotal,
  status: r.status,
});

/* ───────────── Quote ───────────── */

reservationsRouter.post("/quote", optionalAuth, async (req, res) => {
  const body = parseBody(z.object(stayFields), req);
  await validateStayDates(body.checkIn, body.checkOut);
  const q = await quote(body);
  const available = await availableCount(body.roomTypeId, body.checkIn, body.checkOut);
  res.json({ ...q, available });
});

/* ───────────── Create (FR 1.7) ───────────── */

const createSchema = z.object({
  ...stayFields,
  guestId: z.uuid().optional(),
  specialRequests: z.string().trim().max(500).default(""),
  depositPreference: z.enum(["PAY_NOW", "PAY_AT_HOTEL"]).default("PAY_AT_HOTEL"),
  payment: paymentFields.optional(),
});

export async function createReservation(
  tx: Tx,
  input: Omit<z.infer<typeof createSchema>, "payment" | "guestId"> & { guestId: string; source: string; status?: string; roomId?: number | null },
  actor: AuthUser,
) {
  // Serialise bookings per room type so two guests cannot take the last room simultaneously.
  await tx.execute(sql`select pg_advisory_xact_lock(${input.roomTypeId})`);
  const available = await availableCount(input.roomTypeId, input.checkIn, input.checkOut, { tx });
  if (available < 1 && !input.roomId) throw conflict("Sorry, this room type is no longer available for the selected dates");
  const q = await quote(input, tx);
  const [row] = await tx
    .insert(reservations)
    .values({
      code: code("BK", 6),
      guestId: input.guestId,
      roomTypeId: input.roomTypeId,
      roomId: input.roomId ?? null,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      nights: q.nights,
      adults: input.adults,
      children: input.children,
      ratePlan: input.ratePlan,
      offerId: q.offer?.id ?? null,
      specialRequests: input.specialRequests,
      nightly: q.nightly,
      roomTotal: q.roomTotal,
      extraPersonTotal: q.extraPersonTotal,
      discountTotal: q.discountTotal,
      taxTotal: q.taxTotal,
      grandTotal: q.grandTotal,
      depositRequired: q.depositRequired,
      depositPreference: input.depositPreference,
      source: input.source,
      status: input.status ?? "CONFIRMED",
      createdBy: actor.id,
    })
    .returning();
  if (q.offer) await tx.update(offers).set({ usedCount: sql`${offers.usedCount} + 1` }).where(eq(offers.id, q.offer.id));
  await writeHistory(tx, row.id, "CREATED", actor, { next: snapshot(row) });
  await notify(
    {
      userId: row.guestId,
      eventType: "RESERVATION_CONFIRMED",
      title: `Reservation ${row.code} confirmed`,
      message: `${q.roomType.name}, ${row.checkIn} → ${row.checkOut} (${row.nights} night${row.nights > 1 ? "s" : ""}). Total ${inr(row.grandTotal)}.`,
      relatedType: "reservation",
      relatedId: row.id,
    },
    tx,
  );
  await audit({ actor, action: "RESERVATION_CREATED", entityType: "reservation", entityId: row.id, newValue: snapshot(row) }, tx);
  return row;
}

reservationsRouter.post("/", requireAuth, async (req, res) => {
  const body = parseBody(createSchema, req);
  const actor = me(req);
  let guestId = actor.id;
  if (body.guestId && body.guestId !== actor.id) {
    if (!hasPerm(actor, "reservations.manage")) throw forbidden("Only reception can book on behalf of a guest");
    const [g] = await db.select().from(users).where(eq(users.id, body.guestId));
    if (!g || g.roleKey !== "GUEST") throw badRequest("Invalid guest");
    if (g.accountStatus !== "ACTIVE") throw unprocessable("This guest account is not active");
    guestId = g.id;
  } else if (isStaff(actor)) {
    throw badRequest("Select the guest this reservation is for");
  }
  await validateStayDates(body.checkIn, body.checkOut);
  if (body.depositPreference === "PAY_NOW" && !body.payment) throw badRequest("Payment details are required to pay the deposit now");
  if (body.ratePlan === "NON_REFUNDABLE" && body.depositPreference !== "PAY_NOW" && !isStaff(actor))
    throw badRequest("Non-refundable bookings are prepaid. Choose to pay now.");

  const reservation = await db.transaction((tx) =>
    createReservation(tx, { ...body, guestId, source: isStaff(actor) ? "FRONT_DESK" : "ONLINE" }, actor),
  );

  let paymentResult: { ok: boolean; message?: string; reference?: string } | null = null;
  if (body.depositPreference === "PAY_NOW" && body.payment) {
    try {
      const p = await processPayment(
        { ...body.payment, purpose: "DEPOSIT", amount: reservation.depositRequired, reservationId: reservation.id, guestId },
        actor,
      );
      paymentResult = { ok: true, reference: p.reference };
    } catch (err) {
      paymentResult = { ok: false, message: (err as Error).message };
    }
  }
  const [fresh] = await db.select().from(reservations).where(eq(reservations.id, reservation.id));
  res.status(201).json({ reservation: fresh, payment: paymentResult });
});

/* ───────────── Lists ───────────── */

const listSelect = {
  r: reservations,
  guestName: users.fullName,
  guestEmail: users.email,
  guestMobile: users.mobile,
  typeName: roomTypes.name,
  roomNumber: rooms.number,
};

reservationsRouter.get("/mine", requireAuth, async (req, res) => {
  const rows = await db
    .select({ r: reservations, typeName: roomTypes.name, images: roomTypes.images, roomNumber: rooms.number })
    .from(reservations)
    .innerJoin(roomTypes, eq(roomTypes.id, reservations.roomTypeId))
    .leftJoin(rooms, eq(rooms.id, reservations.roomId))
    .where(eq(reservations.guestId, me(req).id))
    .orderBy(desc(reservations.checkIn));
  res.json({ items: rows.map((x) => ({ ...x.r, typeName: x.typeName, image: x.images[0] ?? null, roomNumber: x.roomNumber })) });
});

const listQuery = zPage.extend({
  status: z.string().optional(),
  from: zDate.optional(),
  to: zDate.optional(),
  arrivals: zDate.optional(),
  departures: zDate.optional(),
});

reservationsRouter.get("/", ...requirePerm("reservations.read", "reservations.manage", "frontdesk.operate"), async (req, res) => {
  const q = parseQuery(listQuery, req);
  const where = and(
    q.status ? inArray(reservations.status, q.status.split(",")) : undefined,
    q.from ? gte(reservations.checkIn, q.from) : undefined,
    q.to ? lte(reservations.checkIn, q.to) : undefined,
    q.arrivals ? eq(reservations.checkIn, q.arrivals) : undefined,
    q.departures ? eq(reservations.checkOut, q.departures) : undefined,
    q.q
      ? or(ilike(reservations.code, `%${q.q}%`), ilike(users.fullName, `%${q.q}%`), ilike(users.email, `%${q.q}%`), ilike(users.mobile, `%${q.q}%`))
      : undefined,
  );
  const rows = await db
    .select(listSelect)
    .from(reservations)
    .innerJoin(users, eq(users.id, reservations.guestId))
    .innerJoin(roomTypes, eq(roomTypes.id, reservations.roomTypeId))
    .leftJoin(rooms, eq(rooms.id, reservations.roomId))
    .where(where)
    .orderBy(q.arrivals || q.departures ? asc(reservations.checkIn) : desc(reservations.createdAt))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(reservations)
    .innerJoin(users, eq(users.id, reservations.guestId))
    .where(where);
  res.json({
    items: rows.map((x) => ({ ...x.r, guestName: x.guestName, guestEmail: x.guestEmail, guestMobile: x.guestMobile, typeName: x.typeName, roomNumber: x.roomNumber })),
    total,
    page: q.page,
    pageSize: q.pageSize,
  });
});

/* ───────────── Detail ───────────── */

reservationsRouter.get("/:id", requireAuth, async (req, res) => {
  const r = await loadForUser(String(req.params.id), me(req));
  const [type] = await db.select().from(roomTypes).where(eq(roomTypes.id, r.roomTypeId));
  const [room] = r.roomId ? await db.select().from(rooms).where(eq(rooms.id, r.roomId)) : [null];
  const [guest] = await db.select().from(users).where(eq(users.id, r.guestId));
  const [stay] = await db.select().from(stays).where(eq(stays.reservationId, r.id));
  const [invoice] = await db.select().from(invoices).where(eq(invoices.reservationId, r.id));
  const [offer] = r.offerId ? await db.select().from(offers).where(eq(offers.id, r.offerId)) : [null];
  const pays = await db.select().from(payments).where(eq(payments.reservationId, r.id)).orderBy(desc(payments.createdAt));
  const refs = await db.select().from(refunds).where(eq(refunds.reservationId, r.id)).orderBy(desc(refunds.createdAt));
  const history = await db
    .select({ h: reservationHistory, actor: users.fullName })
    .from(reservationHistory)
    .leftJoin(users, eq(users.id, reservationHistory.actorId))
    .where(eq(reservationHistory.reservationId, r.id))
    .orderBy(desc(reservationHistory.createdAt));
  const [review] = stay ? await db.select().from(reviews).where(eq(reviews.stayId, stay.id)) : [null];
  const paid = round2(pays.filter((p) => p.status === "SUCCESS").reduce((a, p) => a + p.amount, 0));
  const refunded = round2(refs.filter((x) => x.status === "PROCESSED").reduce((a, x) => a + x.amount, 0));
  res.json({
    reservation: r,
    roomType: type,
    room,
    guest: { id: guest.id, fullName: guest.fullName, email: guest.email, mobile: guest.mobile },
    stay: stay ?? null,
    invoice: invoice ?? null,
    offer: offer ? { code: offer.code, name: offer.name } : null,
    payments: pays,
    refunds: refs,
    paid,
    refunded,
    history: history.map((h) => ({ ...h.h, actorName: h.actor })),
    review: review ?? null,
    cancellation: r.status === "CONFIRMED" ? await cancellationTerms(r) : null,
  });
});

/* ───────────── Modify (FR 1.8) ───────────── */

const modifySchema = z.object({
  roomTypeId: stayFields.roomTypeId.optional(),
  checkIn: zDate.optional(),
  checkOut: zDate.optional(),
  adults: stayFields.adults.optional(),
  children: z.coerce.number().int().min(0).max(6).optional(),
  specialRequests: z.string().trim().max(500).optional(),
  reason: z.string().trim().max(200).default(""),
});

reservationsRouter.patch("/:id", requireAuth, async (req, res) => {
  const actor = me(req);
  const current = await loadForUser(String(req.params.id), actor);
  const body = parseBody(modifySchema, req);
  const staffActor = hasPerm(actor, "reservations.manage");
  if (current.guestId !== actor.id && !staffActor) throw forbidden();
  if (current.status !== "CONFIRMED") throw unprocessable(`A ${current.status.toLowerCase().replace("_", " ")} reservation cannot be modified`);
  if (!staffActor && current.checkIn <= today()) throw unprocessable("Reservations can no longer be changed online on or after the arrival date. Please contact the front desk.");

  const next = {
    roomTypeId: body.roomTypeId ?? current.roomTypeId,
    checkIn: body.checkIn ?? current.checkIn,
    checkOut: body.checkOut ?? current.checkOut,
    adults: body.adults ?? current.adults,
    children: body.children ?? current.children,
  };
  const stayChanged =
    next.roomTypeId !== current.roomTypeId || next.checkIn !== current.checkIn || next.checkOut !== current.checkOut ||
    next.adults !== current.adults || next.children !== current.children;
  if (stayChanged && current.ratePlan === "NON_REFUNDABLE" && !staffActor)
    throw unprocessable("Non-refundable reservations cannot be changed. Please contact the front desk.");

  const updated = await db.transaction(async (tx) => {
    let values: Partial<typeof reservations.$inferInsert> = { specialRequests: body.specialRequests ?? current.specialRequests };
    if (stayChanged) {
      await validateStayDates(next.checkIn, next.checkOut);
      await tx.execute(sql`select pg_advisory_xact_lock(${next.roomTypeId})`);
      const available = await availableCount(next.roomTypeId, next.checkIn, next.checkOut, { excludeReservationId: current.id, tx });
      if (available < 1) throw conflict("The requested room type is not available for the new dates");
      let offerCode: string | null = null;
      if (current.offerId) {
        const [o] = await tx.select().from(offers).where(eq(offers.id, current.offerId));
        offerCode = o?.code ?? null;
      }
      const q = await quote({ ...next, ratePlan: current.ratePlan as "FLEXIBLE" | "NON_REFUNDABLE", offerCode }, tx);
      // Keep the assigned room only if it is still valid for the new stay.
      let roomId = current.roomId;
      if (roomId) {
        const free = await freeRooms(next.roomTypeId, next.checkIn, next.checkOut, { excludeReservationId: current.id, tx });
        if (!free.some((f) => f.id === roomId)) {
          const [room] = await tx.select().from(rooms).where(eq(rooms.id, roomId));
          if (room?.status === "RESERVED") await setRoomStatus(tx, roomId, "VACANT", { reason: `Released from ${current.code} (modified)`, actorId: actor.id });
          roomId = null;
        }
      }
      values = {
        ...values,
        ...next,
        roomId,
        nights: q.nights,
        nightly: q.nightly,
        roomTotal: q.roomTotal,
        extraPersonTotal: q.extraPersonTotal,
        discountTotal: q.discountTotal,
        taxTotal: q.taxTotal,
        grandTotal: q.grandTotal,
        depositRequired: q.depositRequired,
      };
    }
    const [row] = await tx.update(reservations).set({ ...values, updatedAt: new Date() }).where(eq(reservations.id, current.id)).returning();
    await writeHistory(tx, row.id, "MODIFIED", actor, { previous: snapshot(current), next: snapshot(row), reason: body.reason });
    const delta = round2(row.grandTotal - current.grandTotal);
    await notify(
      {
        userId: row.guestId,
        eventType: "RESERVATION_MODIFIED",
        title: `Reservation ${row.code} updated`,
        message: stayChanged
          ? `Your stay is now ${row.checkIn} → ${row.checkOut}. New total ${inr(row.grandTotal)} (${delta >= 0 ? "+" : "−"}${inr(Math.abs(delta))}).`
          : "Your special requests were updated.",
        relatedType: "reservation",
        relatedId: row.id,
      },
      tx,
    );
    await audit({ actor, action: "RESERVATION_MODIFIED", entityType: "reservation", entityId: row.id, oldValue: snapshot(current), newValue: snapshot(row) }, tx);
    return row;
  });
  res.json({ reservation: updated });
});

/* ───────────── Cancel (FR 1.8, 1.14) ───────────── */

async function cancellationTerms(r: typeof reservations.$inferSelect) {
  const freeHours = await getSetting("free_cancellation_hours");
  const lateNights = await getSetting("late_cancellation_nights");
  const checkInTime = await getSetting("check_in_time");
  const arrival = new Date(`${r.checkIn}T${checkInTime}:00+05:30`);
  const hoursLeft = (arrival.getTime() - Date.now()) / 3_600_000;
  const { paid, refunded } = await reservationLedger(r.id);
  const net = round2(paid - refunded);
  let fee = 0;
  let policy: string;
  if (r.ratePlan === "NON_REFUNDABLE") {
    fee = r.grandTotal;
    policy = "Non-refundable rate: the full amount is retained.";
  } else if (hoursLeft >= freeHours) {
    policy = `Free cancellation until ${freeHours} hours before arrival.`;
  } else {
    const perNight = r.nights ? (r.grandTotal / r.nights) : r.grandTotal;
    fee = round2(Math.min(r.grandTotal, perNight * lateNights));
    policy = `Late cancellation (within ${freeHours} hours of arrival): ${lateNights} night${lateNights > 1 ? "s" : ""} charged.`;
  }
  const retained = round2(Math.min(net, fee));
  return { free: fee === 0, fee, policy, paid: net, refundable: round2(Math.max(0, net - retained)), hoursUntilArrival: Math.round(hoursLeft) };
}

reservationsRouter.post("/:id/cancel", requireAuth, async (req, res) => {
  const actor = me(req);
  const r = await loadForUser(String(req.params.id), actor);
  const staffActor = hasPerm(actor, "reservations.manage");
  if (r.guestId !== actor.id && !staffActor) throw forbidden();
  const body = parseBody(z.object({ reason: z.string().trim().min(3, "Tell us why you are cancelling").max(300), acceptFee: z.boolean().default(false) }), req);
  if (r.status !== "CONFIRMED") throw unprocessable(`A ${r.status.toLowerCase().replace("_", " ")} reservation cannot be cancelled`);
  const terms = await cancellationTerms(r);
  if (terms.fee > 0 && !body.acceptFee) {
    throw unprocessable(`${terms.policy} A cancellation charge of ${inr(terms.fee)} applies. Confirm to proceed.`, { terms });
  }

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(reservations)
      .set({ status: "CANCELLED", cancellationReason: body.reason, cancellationFee: terms.fee, cancelledAt: new Date(), updatedAt: new Date() })
      .where(eq(reservations.id, r.id))
      .returning();
    if (r.roomId) {
      const [room] = await tx.select().from(rooms).where(eq(rooms.id, r.roomId));
      if (room?.status === "RESERVED") await setRoomStatus(tx, r.roomId, "VACANT", { reason: `Reservation ${r.code} cancelled`, actorId: actor.id });
    }
    if (r.offerId) await tx.update(offers).set({ usedCount: sql`greatest(${offers.usedCount} - 1, 0)` }).where(eq(offers.id, r.offerId));
    // Create refund requests against the original payments.
    let toRefund = terms.refundable;
    const created = [];
    if (toRefund > 0) {
      const pays = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.reservationId, r.id), eq(payments.status, "SUCCESS")))
        .orderBy(desc(payments.createdAt));
      for (const p of pays) {
        if (toRefund <= 0) break;
        const room = round2(p.amount - p.refundedAmount);
        if (room <= 0) continue;
        const amount = round2(Math.min(room, toRefund));
        const [refund] = await tx
          .insert(refunds)
          .values({ reference: code("RF", 8), paymentId: p.id, reservationId: r.id, amount, refundType: "CANCELLATION", reason: body.reason, requestedBy: actor.id })
          .returning();
        created.push(refund);
        toRefund = round2(toRefund - amount);
      }
    }
    await writeHistory(tx, r.id, "CANCELLED", actor, { previous: snapshot(r), next: { status: "CANCELLED", fee: terms.fee }, reason: body.reason });
    await notify(
      {
        userId: r.guestId,
        eventType: "RESERVATION_CANCELLED",
        title: `Reservation ${r.code} cancelled`,
        message:
          terms.refundable > 0
            ? `Your reservation was cancelled. A refund of ${inr(terms.refundable)} has been initiated.`
            : `Your reservation was cancelled.${terms.fee > 0 ? ` Cancellation charge: ${inr(terms.fee)}.` : ""}`,
        relatedType: "reservation",
        relatedId: r.id,
      },
      tx,
    );
    await audit({ actor, action: "RESERVATION_CANCELLED", entityType: "reservation", entityId: r.id, oldValue: snapshot(r), newValue: { status: "CANCELLED", fee: terms.fee, reason: body.reason } }, tx);
    return { reservation: row, refunds: created };
  });
  res.json({ ...result, terms });
});

/* ───────────── Deposit payment (FR 1.13 / 1.14) ───────────── */

reservationsRouter.post("/:id/pay", requireAuth, async (req, res) => {
  const actor = me(req);
  const r = await loadForUser(String(req.params.id), actor);
  if (r.guestId !== actor.id && !hasPerm(actor, "payments.process")) throw forbidden();
  const body = parseBody(paymentFields.extend({ amount: z.coerce.number().positive().optional() }), req);
  if (!["CONFIRMED", "CHECKED_IN"].includes(r.status)) throw unprocessable("Payments can only be made on active reservations");
  if (body.method === "CASH" && !hasPerm(actor, "payments.process")) throw badRequest("Cash payments are accepted at the front desk");
  const due = round2(r.depositRequired - r.depositPaid);
  const amount = body.amount ?? due;
  if (amount <= 0) throw unprocessable("The deposit for this reservation is already paid");
  if (amount > round2(r.grandTotal - r.depositPaid) + 0.01) throw badRequest("Amount exceeds the reservation balance");
  const payment = await processPayment({ ...body, amount, purpose: "DEPOSIT", reservationId: r.id, guestId: r.guestId }, actor);
  res.status(201).json({ payment });
});

/* ───────────── Room assignment (FR 1.10) ───────────── */

reservationsRouter.get("/:id/free-rooms", ...requirePerm("frontdesk.operate"), async (req, res) => {
  const r = await loadForUser(String(req.params.id), me(req));
  const items = await freeRooms(r.roomTypeId, r.checkIn, r.checkOut, { excludeReservationId: r.id });
  res.json({ items });
});

reservationsRouter.post("/:id/assign-room", ...requirePerm("frontdesk.operate"), async (req, res) => {
  const actor = me(req);
  const r = await loadForUser(String(req.params.id), actor);
  const { roomId } = parseBody(z.object({ roomId: z.coerce.number().int().positive().nullable() }), req);
  if (r.status !== "CONFIRMED") throw unprocessable("Rooms can only be assigned to confirmed reservations before check-in");
  const updated = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${r.roomTypeId})`);
    if (r.roomId && r.roomId !== roomId) {
      const [prev] = await tx.select().from(rooms).where(eq(rooms.id, r.roomId));
      if (prev?.status === "RESERVED") await setRoomStatus(tx, prev.id, "VACANT", { reason: `Unassigned from ${r.code}`, actorId: actor.id });
    }
    if (roomId) {
      const [room] = await tx.select().from(rooms).where(eq(rooms.id, roomId));
      if (!room) throw notFound("Room");
      if (room.roomTypeId !== r.roomTypeId) throw unprocessable(`Room ${room.number} belongs to a different room type than this reservation`);
      const free = await freeRooms(r.roomTypeId, r.checkIn, r.checkOut, { excludeReservationId: r.id, tx });
      if (!free.some((f) => f.id === roomId)) throw conflict(`Room ${room.number} is already occupied, assigned or blocked for these dates`);
      if (r.checkIn === today() && ["VACANT", "INSPECTED"].includes(room.status)) {
        await setRoomStatus(tx, roomId, "RESERVED", { reason: `Assigned to ${r.code}`, actorId: actor.id });
      }
    }
    const [row] = await tx.update(reservations).set({ roomId, updatedAt: new Date() }).where(eq(reservations.id, r.id)).returning();
    await writeHistory(tx, r.id, "ROOM_ASSIGNED", actor, { previous: { roomId: r.roomId }, next: { roomId } });
    await audit({ actor, action: "ROOM_ASSIGNED", entityType: "reservation", entityId: r.id, oldValue: { roomId: r.roomId }, newValue: { roomId } }, tx);
    return row;
  });
  res.json({ reservation: updated });
});

reservationsRouter.post("/:id/no-show", ...requirePerm("frontdesk.operate"), async (req, res) => {
  const actor = me(req);
  const r = await loadForUser(String(req.params.id), actor);
  if (r.status !== "CONFIRMED") throw unprocessable("Only confirmed reservations can be marked as no-show");
  if (r.checkIn > today()) throw unprocessable("A guest can only be marked as no-show on or after the arrival date");
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx.update(reservations).set({ status: "NO_SHOW", updatedAt: new Date() }).where(eq(reservations.id, r.id)).returning();
    if (r.roomId) {
      const [room] = await tx.select().from(rooms).where(eq(rooms.id, r.roomId));
      if (room?.status === "RESERVED") await setRoomStatus(tx, r.roomId, "VACANT", { reason: `No-show ${r.code}`, actorId: actor.id });
    }
    await writeHistory(tx, r.id, "NO_SHOW", actor, { previous: snapshot(r) });
    await audit({ actor, action: "RESERVATION_NO_SHOW", entityType: "reservation", entityId: r.id }, tx);
    return row;
  });
  res.json({ reservation: updated });
});
