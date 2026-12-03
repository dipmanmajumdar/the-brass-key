import { and, eq, sql } from "drizzle-orm";
import { db, type Tx } from "../db/client.js";
import {
  folioCharges,
  invoices,
  orders,
  payments,
  refunds,
  reservations,
  roomTypes,
  stays,
  type InvoiceLine,
} from "../db/schema.js";
import type { AuthUser } from "../middleware/auth.js";
import { audit } from "./audit.js";
import { code } from "./codes.js";
import { hotelHour, today } from "./dates.js";
import { AppError, badRequest, conflict, notFound } from "./errors.js";
import * as gateway from "./gateway.js";
import { round2, sum } from "./money.js";
import { notify } from "./notify.js";
import { activeRules, categoryTaxLines, mergeTaxLines, roomTaxLines } from "./pricing.js";
import { getSetting } from "./settings.js";

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/* ───────────── Money received / refunded per reservation ───────────── */

export async function reservationLedger(reservationId: string, tx: Tx = db) {
  const [paid] = await tx
    .select({ total: sql<string>`coalesce(sum(${payments.amount}), 0)` })
    .from(payments)
    .where(and(eq(payments.reservationId, reservationId), eq(payments.status, "SUCCESS")));
  const [refunded] = await tx
    .select({ total: sql<string>`coalesce(sum(${refunds.amount}), 0)` })
    .from(refunds)
    .where(and(eq(refunds.reservationId, reservationId), eq(refunds.status, "PROCESSED")));
  return { paid: round2(Number(paid.total)), refunded: round2(Number(refunded.total)) };
}

/** Re-derives invoice paid/balance/status from the payment ledger. */
export async function syncInvoice(reservationId: string, tx: Tx = db) {
  const [invoice] = await tx.select().from(invoices).where(eq(invoices.reservationId, reservationId));
  if (!invoice) return null;
  const { paid, refunded } = await reservationLedger(reservationId, tx);
  const balance = round2(invoice.total - paid + refunded);
  const status = invoice.status === "DRAFT" ? "DRAFT" : balance <= 0 ? "PAID" : "ISSUED";
  const [updated] = await tx
    .update(invoices)
    .set({ amountPaid: paid, amountRefunded: refunded, balance, status, updatedAt: new Date() })
    .where(eq(invoices.id, invoice.id))
    .returning();
  return updated;
}

/* ───────────── Invoice generation (FR 1.12) ───────────── */

export async function buildInvoice(
  tx: Tx,
  stayId: string,
  opts: { issue?: boolean; departNow?: boolean; applyLateCheckout?: boolean } = {},
) {
  const [stay] = await tx.select().from(stays).where(eq(stays.id, stayId));
  if (!stay) throw notFound("Stay");
  const [res] = await tx.select().from(reservations).where(eq(reservations.id, stay.reservationId));
  const [type] = await tx.select().from(roomTypes).where(eq(roomTypes.id, res.roomTypeId));

  // Bill nights actually stayed when departing early (minimum one night).
  const departDate = opts.departNow ? (today() < res.checkOut ? today() : res.checkOut) : res.checkOut;
  let billed = res.nightly.filter((n) => n.date < departDate);
  if (!billed.length) billed = res.nightly.slice(0, 1);
  const fullRoom = res.roomTotal + res.extraPersonTotal;
  const extraPerNight = res.nights ? res.extraPersonTotal / res.nights : 0;
  const billedRoom = sum(billed.map((n) => n.rate));
  const billedExtra = round2(extraPerNight * billed.length);
  const discount = fullRoom > 0 ? round2(res.discountTotal * ((billedRoom + billedExtra) / fullRoom)) : 0;
  const netFactor = billedRoom + billedExtra > 0 ? (billedRoom + billedExtra - discount) / (billedRoom + billedExtra) : 1;

  const lines: InvoiceLine[] = [];
  const byRate = new Map<string, { count: number; rate: number; label: string }>();
  for (const n of billed) {
    const key = `${n.rate}|${n.label}`;
    const g = byRate.get(key) ?? { count: 0, rate: n.rate, label: n.label };
    g.count++;
    byRate.set(key, g);
  }
  for (const g of byRate.values()) {
    lines.push({
      category: "ROOM",
      description: `${type.name} — ${g.label}`,
      quantity: g.count,
      unitPrice: g.rate,
      amount: round2(g.rate * g.count),
    });
  }
  if (billedExtra > 0)
    lines.push({ category: "ROOM", description: "Extra adult charge", quantity: billed.length, unitPrice: round2(extraPerNight), amount: billedExtra });

  const rules = await activeRules(today(), tx);
  const folio = await tx
    .select()
    .from(folioCharges)
    .where(and(eq(folioCharges.stayId, stayId), eq(folioCharges.voided, false)));
  for (const c of folio) {
    lines.push({ category: c.category, description: c.description, quantity: c.quantity, unitPrice: c.unitPrice, amount: c.amount });
  }

  if (opts.applyLateCheckout) {
    const fee = rules.find((r) => r.chargeType === "LATE_CHECKOUT");
    if (fee) {
      const amount = fee.calc === "PERCENT" ? round2((billed[billed.length - 1].rate * fee.value) / 100) : fee.value;
      lines.push({ category: "SERVICE", description: fee.name, quantity: 1, unitPrice: amount, amount });
    }
  }

  const foodBase = sum(lines.filter((l) => l.category === "FOOD").map((l) => l.amount));
  const serviceBase = sum(lines.filter((l) => ["SERVICE", "EXTRA"].includes(l.category)).map((l) => l.amount));
  const taxLines = mergeTaxLines(
    roomTaxLines(billed.map((n) => ({ date: n.date, net: round2((n.rate + extraPerNight) * netFactor) })), rules),
    categoryTaxLines("FOOD", foodBase, rules),
    categoryTaxLines("SERVICE", serviceBase, rules),
  );
  const adjustments = sum(lines.filter((l) => l.category === "ADJUSTMENT").map((l) => l.amount));
  const subtotal = round2(sum(lines.filter((l) => l.category !== "ADJUSTMENT").map((l) => l.amount)) + adjustments);
  const taxTotal = sum(taxLines.map((t) => t.amount));
  const total = round2(subtotal - discount + taxTotal);

  const [existing] = await tx.select().from(invoices).where(eq(invoices.stayId, stayId));
  if (existing && existing.status !== "DRAFT") {
    throw conflict(`Invoice ${existing.number} has already been issued`);
  }
  const values = {
    lines,
    taxLines,
    subtotal,
    discount,
    taxTotal,
    total,
    balance: total,
    status: opts.issue ? "ISSUED" : "DRAFT",
    issuedAt: opts.issue ? new Date() : null,
    updatedAt: new Date(),
  };
  if (existing) {
    await tx.update(invoices).set(values).where(eq(invoices.id, existing.id));
  } else {
    const year = new Date().getFullYear();
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int + 1` }).from(invoices);
    await tx.insert(invoices).values({
      ...values,
      number: `INV-${year}-${String(n).padStart(5, "0")}-${code("X", 3).slice(2)}`,
      stayId,
      reservationId: res.id,
      guestId: stay.guestId,
    });
  }
  return syncInvoice(res.id, tx);
}

/** Whether departing now would incur the late check-out fee. */
export async function isLateCheckout(expectedCheckOut: string) {
  const hour = await getSetting("late_checkout_after_hour");
  return today() === expectedCheckOut ? hotelHour() >= hour : today() > expectedCheckOut;
}

/* ───────────── Payments (FR 1.13) ───────────── */

export type PayInput = gateway.ChargeRequest & {
  purpose: "DEPOSIT" | "INVOICE" | "ORDER";
  reservationId?: string;
  invoiceId?: string;
  orderId?: number;
  guestId?: string | null;
  idempotencyKey?: string;
};

export async function processPayment(input: PayInput, actor: AuthUser) {
  if (!(input.amount > 0)) throw badRequest("Amount must be greater than zero");
  const invalid = gateway.validateInstrument(input);
  if (invalid) throw badRequest(invalid);
  if (input.idempotencyKey) {
    const [dup] = await db.select().from(payments).where(eq(payments.idempotencyKey, input.idempotencyKey));
    if (dup) throw conflict("This payment has already been submitted", { paymentId: dup.id, status: dup.status });
  }

  const result = await gateway.charge(input);
  const reference = code("PAY", 8);
  const payment = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(payments)
      .values({
        reference,
        reservationId: input.reservationId ?? null,
        invoiceId: input.invoiceId ?? null,
        orderId: input.orderId ?? null,
        guestId: input.guestId ?? null,
        purpose: input.purpose,
        amount: round2(input.amount),
        method: input.method,
        instrument: result.instrument,
        status: result.ok ? "SUCCESS" : "FAILED",
        gatewayRef: result.ok ? result.gatewayRef : null,
        failureReason: result.ok ? null : result.reason,
        idempotencyKey: input.idempotencyKey ?? null,
        createdBy: actor.id,
      })
      .returning();
    if (result.ok) {
      if (input.reservationId) {
        if (input.purpose === "DEPOSIT") {
          await tx
            .update(reservations)
            .set({ depositPaid: sql`${reservations.depositPaid} + ${row.amount}`, updatedAt: new Date() })
            .where(eq(reservations.id, input.reservationId));
        }
        await syncInvoice(input.reservationId, tx);
      }
      if (input.orderId) {
        await tx.update(orders).set({ paymentStatus: "PAID", updatedAt: new Date() }).where(eq(orders.id, input.orderId));
      }
      if (input.guestId) {
        await notify(
          {
            userId: input.guestId,
            eventType: "PAYMENT_RECEIVED",
            title: "Payment received",
            message: `We received ${inr(row.amount)} via ${row.instrument}. Reference ${row.reference}.`,
            relatedType: "payment",
            relatedId: row.id,
          },
          tx,
        );
      }
    }
    await audit(
      {
        actor,
        action: result.ok ? "PAYMENT_SUCCESS" : "PAYMENT_FAILED",
        entityType: "payment",
        entityId: row.id,
        newValue: { reference, amount: row.amount, method: row.method, purpose: row.purpose, reason: row.failureReason },
        result: result.ok ? "SUCCESS" : "FAILURE",
      },
      tx,
    );
    return row;
  });
  if (!result.ok) {
    throw new AppError(402, "PAYMENT_FAILED", result.reason, { paymentId: payment.id, reference: payment.reference });
  }
  return payment;
}
