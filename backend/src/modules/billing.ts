import { Router } from "express";
import { z } from "zod";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { invoices, payments, refunds, reservations, rooms, stays, users } from "../db/schema.js";
import { hasPerm, me, requireAuth, requirePerm } from "../middleware/auth.js";
import { parseBody, parseQuery, zPage } from "../middleware/validate.js";
import { audit } from "../lib/audit.js";
import { processPayment, reservationLedger, syncInvoice } from "../lib/billing.js";
import { code } from "../lib/codes.js";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../lib/errors.js";
import * as gateway from "../lib/gateway.js";
import { round2 } from "../lib/money.js";
import { notify } from "../lib/notify.js";
import { getAllSettings } from "../lib/settings.js";
import { paymentFields } from "./reservations.js";

export const billingRouter = Router();

/* ───────────── Invoices ───────────── */

billingRouter.get("/invoices", ...requirePerm("billing.manage", "payments.process"), async (req, res) => {
  const q = parseQuery(zPage.extend({ status: z.string().optional() }), req);
  const where = and(
    q.status ? inArray(invoices.status, q.status.split(",")) : undefined,
    q.q ? or(ilike(invoices.number, `%${q.q}%`), ilike(users.fullName, `%${q.q}%`), ilike(reservations.code, `%${q.q}%`)) : undefined,
  );
  const rows = await db
    .select({ i: invoices, guestName: users.fullName, code: reservations.code, roomNumber: rooms.number })
    .from(invoices)
    .innerJoin(users, eq(users.id, invoices.guestId))
    .innerJoin(reservations, eq(reservations.id, invoices.reservationId))
    .innerJoin(stays, eq(stays.id, invoices.stayId))
    .innerJoin(rooms, eq(rooms.id, stays.roomId))
    .where(where)
    .orderBy(desc(invoices.updatedAt))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(invoices)
    .innerJoin(users, eq(users.id, invoices.guestId))
    .innerJoin(reservations, eq(reservations.id, invoices.reservationId))
    .where(where);
  res.json({ items: rows.map((r) => ({ ...r.i, guestName: r.guestName, reservationCode: r.code, roomNumber: r.roomNumber })), total });
});

billingRouter.get("/invoices/mine", requireAuth, async (req, res) => {
  const rows = await db
    .select({ i: invoices, code: reservations.code })
    .from(invoices)
    .innerJoin(reservations, eq(reservations.id, invoices.reservationId))
    .where(and(eq(invoices.guestId, me(req).id), inArray(invoices.status, ["ISSUED", "PAID"])))
    .orderBy(desc(invoices.createdAt));
  res.json({ items: rows.map((r) => ({ ...r.i, reservationCode: r.code })) });
});

billingRouter.get("/invoices/:id", requireAuth, async (req, res) => {
  const [inv] = await db.select().from(invoices).where(eq(invoices.id, String(req.params.id)));
  if (!inv) throw notFound("Invoice");
  const user = me(req);
  if (inv.guestId !== user.id && !hasPerm(user, "billing.manage", "payments.process")) throw forbidden();
  if (inv.guestId === user.id && inv.status === "DRAFT") throw notFound("Invoice");
  const [r] = await db.select().from(reservations).where(eq(reservations.id, inv.reservationId));
  const [stay] = await db.select().from(stays).where(eq(stays.id, inv.stayId));
  const [room] = await db.select().from(rooms).where(eq(rooms.id, stay.roomId));
  const [guest] = await db.select().from(users).where(eq(users.id, inv.guestId));
  const pays = await db.select().from(payments).where(and(eq(payments.reservationId, r.id), eq(payments.status, "SUCCESS"))).orderBy(payments.createdAt);
  const refs = await db.select().from(refunds).where(and(eq(refunds.reservationId, r.id), eq(refunds.status, "PROCESSED")));
  const hotel = Object.fromEntries((await getAllSettings()).map((s) => [s.key, s.value]));
  res.json({
    invoice: inv,
    reservation: { id: r.id, code: r.code, checkIn: r.checkIn, checkOut: r.checkOut, adults: r.adults, children: r.children },
    stay: { checkInAt: stay.checkInAt, checkOutAt: stay.checkOutAt },
    room: { number: room.number },
    guest: { fullName: guest.fullName, email: guest.email, mobile: guest.mobile, address: [guest.address, guest.city, guest.country].filter(Boolean).join(", ") },
    payments: pays,
    refunds: refs,
    hotel: { name: hotel.hotel_name, address: hotel.hotel_address, phone: hotel.hotel_phone, email: hotel.hotel_email, gstin: hotel.gstin },
  });
});

/* ───────────── Payments (FR 1.13) ───────────── */

billingRouter.get("/payments", ...requirePerm("payments.process", "billing.manage", "refunds.approve"), async (req, res) => {
  const q = parseQuery(zPage.extend({ status: z.string().optional() }), req);
  const where = and(
    q.status ? eq(payments.status, q.status) : undefined,
    q.q ? or(ilike(payments.reference, `%${q.q}%`), ilike(users.fullName, `%${q.q}%`)) : undefined,
  );
  const rows = await db
    .select({ p: payments, guestName: users.fullName, code: reservations.code })
    .from(payments)
    .leftJoin(users, eq(users.id, payments.guestId))
    .leftJoin(reservations, eq(reservations.id, payments.reservationId))
    .where(where)
    .orderBy(desc(payments.createdAt))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(payments).leftJoin(users, eq(users.id, payments.guestId)).where(where);
  res.json({ items: rows.map((r) => ({ ...r.p, guestName: r.guestName, reservationCode: r.code })), total });
});

billingRouter.post("/invoices/:id/pay", requireAuth, async (req, res) => {
  const [inv] = await db.select().from(invoices).where(eq(invoices.id, String(req.params.id)));
  if (!inv) throw notFound("Invoice");
  const user = me(req);
  if (inv.guestId !== user.id && !hasPerm(user, "payments.process")) throw forbidden();
  const body = parseBody(paymentFields.extend({ amount: z.coerce.number().positive().optional() }), req);
  if (body.method === "CASH" && !hasPerm(user, "payments.process")) throw badRequest("Cash is accepted at the front desk");
  const fresh = await syncInvoice(inv.reservationId);
  const amount = body.amount ?? fresh!.balance;
  if (fresh!.balance <= 0) throw unprocessable("This invoice is already settled");
  if (amount > fresh!.balance + 0.01) throw badRequest("Amount exceeds the invoice balance");
  const payment = await processPayment({ ...body, amount, purpose: "INVOICE", reservationId: inv.reservationId, invoiceId: inv.id, guestId: inv.guestId }, user);
  res.status(201).json({ payment, invoice: await syncInvoice(inv.reservationId) });
});

/* ───────────── Refunds & deposits (FR 1.14) ───────────── */

billingRouter.get("/refunds", ...requirePerm("refunds.request", "refunds.approve"), async (req, res) => {
  const q = parseQuery(zPage.extend({ status: z.string().optional() }), req);
  const rows = await db
    .select({ r: refunds, payRef: payments.reference, method: payments.method, instrument: payments.instrument, code: reservations.code, guestName: users.fullName })
    .from(refunds)
    .innerJoin(payments, eq(payments.id, refunds.paymentId))
    .leftJoin(reservations, eq(reservations.id, refunds.reservationId))
    .leftJoin(users, eq(users.id, reservations.guestId))
    .where(q.status ? eq(refunds.status, q.status) : undefined)
    .orderBy(desc(refunds.createdAt))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  res.json({
    items: rows.map((x) => ({ ...x.r, paymentReference: x.payRef, method: x.method, instrument: x.instrument, reservationCode: x.code, guestName: x.guestName })),
  });
});

const refundSchema = z.object({
  paymentId: z.uuid(),
  amount: z.coerce.number().positive("Refund amount must be positive"),
  refundType: z.enum(["CANCELLATION", "OVERPAYMENT", "FAILED_TRANSACTION", "ADJUSTMENT"]),
  reason: z.string().trim().min(5, "Describe the reason").max(300),
});

billingRouter.post("/refunds", ...requirePerm("refunds.request"), async (req, res) => {
  const body = parseBody(refundSchema, req);
  const [p] = await db.select().from(payments).where(eq(payments.id, body.paymentId));
  if (!p) throw notFound("Payment");
  if (p.status !== "SUCCESS") throw unprocessable("Only successful payments can be refunded");
  const pending = await db
    .select({ total: sql<string>`coalesce(sum(${refunds.amount}),0)` })
    .from(refunds)
    .where(and(eq(refunds.paymentId, p.id), inArray(refunds.status, ["PENDING", "PROCESSED"])));
  const remaining = round2(p.amount - Number(pending[0].total));
  if (body.amount > remaining + 0.001) throw unprocessable(`Invalid refund amount: at most ₹${remaining.toLocaleString("en-IN")} can still be refunded on this payment`);
  const dup = await db.select().from(refunds).where(and(eq(refunds.paymentId, p.id), eq(refunds.status, "PENDING"), eq(refunds.amount, round2(body.amount))));
  if (dup.length) throw conflict("A matching refund request is already pending for this payment");
  const [row] = await db
    .insert(refunds)
    .values({ reference: code("RF", 8), paymentId: p.id, reservationId: p.reservationId, amount: round2(body.amount), refundType: body.refundType, reason: body.reason, requestedBy: me(req).id })
    .returning();
  await audit({ actor: me(req), action: "REFUND_REQUESTED", entityType: "refund", entityId: row.id, newValue: row });
  res.status(201).json(row);
});

billingRouter.post("/refunds/:id/decision", ...requirePerm("refunds.approve"), async (req, res) => {
  const body = parseBody(z.object({ approve: z.boolean(), note: z.string().trim().max(300).default("") }), req);
  const [refund] = await db.select().from(refunds).where(eq(refunds.id, String(req.params.id)));
  if (!refund) throw notFound("Refund");
  if (refund.status !== "PENDING") throw conflict(`Refund already ${refund.status.toLowerCase()}`);
  const [p] = await db.select().from(payments).where(eq(payments.id, refund.paymentId));
  if (!body.approve) {
    const [row] = await db.update(refunds).set({ status: "REJECTED", decidedBy: me(req).id, decisionNote: body.note }).where(eq(refunds.id, refund.id)).returning();
    await audit({ actor: me(req), action: "REFUND_REJECTED", entityType: "refund", entityId: refund.id, newValue: { note: body.note } });
    return res.json(row);
  }
  if (round2(p.refundedAmount + refund.amount) > p.amount + 0.001) throw unprocessable("Refund exceeds the original payment");
  const result = await gateway.refund(refund.amount, p.gatewayRef);
  const row = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(refunds)
      .set({ status: "PROCESSED", gatewayRef: result.gatewayRef, decidedBy: me(req).id, decisionNote: body.note, processedAt: new Date() })
      .where(eq(refunds.id, refund.id))
      .returning();
    await tx.update(payments).set({ refundedAmount: round2(p.refundedAmount + refund.amount) }).where(eq(payments.id, p.id));
    if (refund.reservationId) await syncInvoice(refund.reservationId, tx);
    if (p.guestId) {
      await notify(
        {
          userId: p.guestId,
          eventType: "REFUND_PROCESSED",
          title: "Refund processed",
          message: `₹${refund.amount.toLocaleString("en-IN")} has been refunded to ${p.instrument}. Reference ${refund.reference}.`,
          relatedType: "refund",
          relatedId: refund.id,
        },
        tx,
      );
    }
    await audit({ actor: me(req), action: "REFUND_PROCESSED", entityType: "refund", entityId: refund.id, newValue: { amount: refund.amount, gatewayRef: result.gatewayRef } }, tx);
    return updated;
  });
  res.json(row);
});

/** Ledger summary for a reservation (used by deposit management UI). */
billingRouter.get("/ledger/:reservationId", ...requirePerm("billing.manage", "payments.process"), async (req, res) => {
  res.json(await reservationLedger(String(req.params.reservationId)));
});
