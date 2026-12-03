import { and, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import { db, type Tx } from "../db/client.js";
import { chargeRules, offers, reservations, roomBlocks, roomTypes, rooms, seasonalRates, type NightlyRate, type TaxLine } from "../db/schema.js";
import { addDays, eachNight, nightsBetween, today } from "./dates.js";
import { badRequest, notFound, unprocessable } from "./errors.js";
import { round2, sum } from "./money.js";
import { getSetting } from "./settings.js";

export const ACTIVE_RESERVATION = ["CONFIRMED", "CHECKED_IN"] as const;
export const STANDARD_OCCUPANCY = 2;

type ChargeRule = typeof chargeRules.$inferSelect;

/* ───────────── Stay-date validation ───────────── */

export async function validateStayDates(checkIn: string, checkOut: string, opts: { allowPast?: boolean } = {}) {
  const nights = nightsBetween(checkIn, checkOut);
  if (nights < 1) throw badRequest("Check-out must be at least one night after check-in");
  if (!opts.allowPast && checkIn < today()) throw badRequest("Check-in date cannot be in the past");
  const max = await getSetting("max_stay_nights");
  if (nights > max) throw badRequest(`Stays are limited to ${max} nights`);
  const window = await getSetting("booking_window_days");
  if (checkIn > addDays(today(), window)) throw badRequest(`Reservations open ${window} days in advance`);
  return nights;
}

/* ───────────── Availability (FR 1.4, 1.6) ───────────── */

/** Rooms of a type that are free for the whole [checkIn, checkOut) period. */
export async function freeRooms(
  roomTypeId: number,
  checkIn: string,
  checkOut: string,
  opts: { excludeReservationId?: string; tx?: Tx } = {},
) {
  const tx = opts.tx ?? db;
  const candidates = await tx
    .select({ id: rooms.id, number: rooms.number, floor: rooms.floor, status: rooms.status })
    .from(rooms)
    .where(and(eq(rooms.roomTypeId, roomTypeId), eq(rooms.active, true), ne(rooms.status, "OUT_OF_SERVICE")));
  if (!candidates.length) return [];
  const ids = candidates.map((r) => r.id);
  const blocked = await tx
    .select({ roomId: roomBlocks.roomId })
    .from(roomBlocks)
    .where(and(inArray(roomBlocks.roomId, ids), eq(roomBlocks.active, true), lt(roomBlocks.startDate, checkOut), gt(roomBlocks.endDate, checkIn)));
  const taken = await tx
    .select({ roomId: reservations.roomId })
    .from(reservations)
    .where(
      and(
        inArray(reservations.roomId, ids),
        inArray(reservations.status, [...ACTIVE_RESERVATION]),
        lt(reservations.checkIn, checkOut),
        gt(reservations.checkOut, checkIn),
        opts.excludeReservationId ? ne(reservations.id, opts.excludeReservationId) : undefined,
      ),
    );
  const unavailable = new Set([...blocked.map((b) => b.roomId), ...taken.map((t) => t.roomId)]);
  return candidates.filter((r) => !unavailable.has(r.id));
}

/**
 * Number of rooms of a type still sellable for the period:
 * free rooms minus reservations of that type which do not yet have a room assigned.
 */
export async function availableCount(
  roomTypeId: number,
  checkIn: string,
  checkOut: string,
  opts: { excludeReservationId?: string; tx?: Tx } = {},
) {
  const tx = opts.tx ?? db;
  const free = await freeRooms(roomTypeId, checkIn, checkOut, opts);
  const [{ count }] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(reservations)
    .where(
      and(
        eq(reservations.roomTypeId, roomTypeId),
        sql`${reservations.roomId} is null`,
        inArray(reservations.status, [...ACTIVE_RESERVATION]),
        lt(reservations.checkIn, checkOut),
        gt(reservations.checkOut, checkIn),
        opts.excludeReservationId ? ne(reservations.id, opts.excludeReservationId) : undefined,
      ),
    );
  return Math.max(0, free.length - count);
}

/* ───────────── Rates ───────────── */

export async function nightlyRates(roomTypeId: number, checkIn: string, checkOut: string, tx: Tx = db): Promise<NightlyRate[]> {
  const [type] = await tx.select().from(roomTypes).where(eq(roomTypes.id, roomTypeId));
  if (!type || !type.active) throw notFound("Room type");
  const seasons = await tx
    .select()
    .from(seasonalRates)
    .where(and(eq(seasonalRates.roomTypeId, roomTypeId), eq(seasonalRates.active, true)));
  return eachNight(checkIn, checkOut).map((date) => {
    const season = seasons.find((s) => s.startDate <= date && s.endDate >= date);
    return season ? { date, rate: season.rate, label: season.name } : { date, rate: type.baseRate, label: "Standard rate" };
  });
}

export async function activeRules(onDate: string, tx: Tx = db): Promise<ChargeRule[]> {
  const rows = await tx.select().from(chargeRules).where(eq(chargeRules.active, true));
  return rows.filter((r) => r.validFrom <= onDate && (!r.validTo || r.validTo >= onDate));
}

const appliesTo = (rule: ChargeRule, category: "ROOM" | "FOOD" | "SERVICE") =>
  rule.appliesTo === category || rule.appliesTo === "ALL";

const inSlab = (rule: ChargeRule, base: number) =>
  (rule.minBase == null || base >= rule.minBase) && (rule.maxBase == null || base < rule.maxBase);

/** Room taxes are evaluated per night so slab-based GST uses each night's tariff. */
export function roomTaxLines(nights: { date: string; net: number }[], rules: ChargeRule[]): TaxLine[] {
  const lines = new Map<number, TaxLine>();
  for (const night of nights) {
    for (const rule of rules) {
      if (!["TAX", "SERVICE_CHARGE"].includes(rule.chargeType) || !appliesTo(rule, "ROOM")) continue;
      if (rule.validFrom > night.date || (rule.validTo && rule.validTo < night.date)) continue;
      if (!inSlab(rule, night.net)) continue;
      const amount = rule.calc === "PERCENT" ? (night.net * rule.value) / 100 : rule.value;
      const line = lines.get(rule.id) ?? { code: rule.code, name: rule.name, rate: rule.value, calc: rule.calc, base: 0, amount: 0 };
      line.base = round2(line.base + night.net);
      line.amount = round2(line.amount + amount);
      lines.set(rule.id, line);
    }
  }
  return [...lines.values()];
}

export function categoryTaxLines(category: "FOOD" | "SERVICE", base: number, rules: ChargeRule[]): TaxLine[] {
  if (base <= 0) return [];
  return rules
    .filter((r) => ["TAX", "SERVICE_CHARGE"].includes(r.chargeType) && appliesTo(r, category) && inSlab(r, base))
    .map((r) => ({
      code: r.code,
      name: r.name,
      rate: r.value,
      calc: r.calc,
      base: round2(base),
      amount: round2(r.calc === "PERCENT" ? (base * r.value) / 100 : r.value),
    }));
}

export function mergeTaxLines(...groups: TaxLine[][]): TaxLine[] {
  const map = new Map<string, TaxLine>();
  for (const line of groups.flat()) {
    const key = `${line.code}|${line.rate}`;
    const existing = map.get(key);
    if (existing) {
      existing.base = round2(existing.base + line.base);
      existing.amount = round2(existing.amount + line.amount);
    } else map.set(key, { ...line });
  }
  return [...map.values()];
}

/* ───────────── Offers (FR 1.23) ───────────── */

export async function resolveOffer(
  code: string,
  ctx: { roomTypeId: number; checkIn: string; nights: number },
  tx: Tx = db,
) {
  const [offer] = await tx.select().from(offers).where(eq(offers.code, code.trim().toUpperCase()));
  if (!offer || !offer.active) throw unprocessable("This offer code is not valid");
  if (ctx.checkIn < offer.validFrom || ctx.checkIn > offer.validTo) throw unprocessable("This offer has expired or is not valid for these dates");
  if (ctx.nights < offer.minNights) throw unprocessable(`This offer requires a minimum stay of ${offer.minNights} nights`);
  if (offer.eligibleRoomTypeIds.length && !offer.eligibleRoomTypeIds.includes(ctx.roomTypeId))
    throw unprocessable("This offer is not available for the selected room");
  if (offer.usageLimit != null && offer.usedCount >= offer.usageLimit) throw unprocessable("This offer has been fully redeemed");
  return offer;
}

/* ───────────── Quote (FR 1.7) ───────────── */

export type QuoteInput = {
  roomTypeId: number;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  ratePlan: "FLEXIBLE" | "NON_REFUNDABLE";
  offerCode?: string | null;
};

export async function quote(input: QuoteInput, tx: Tx = db) {
  const [type] = await tx.select().from(roomTypes).where(eq(roomTypes.id, input.roomTypeId));
  if (!type || !type.active) throw notFound("Room type");
  if (input.adults + input.children > type.capacity)
    throw badRequest(`${type.name} accommodates up to ${type.capacity} guests`);
  if (input.adults < 1) throw badRequest("At least one adult is required");

  const nightly = await nightlyRates(input.roomTypeId, input.checkIn, input.checkOut, tx);
  const nights = nightly.length;
  const roomTotal = sum(nightly.map((n) => n.rate));
  const rules = await activeRules(input.checkIn, tx);

  const extraRule = rules.find((r) => r.chargeType === "EXTRA_PERSON");
  const extraAdults = Math.max(0, input.adults - STANDARD_OCCUPANCY);
  const extraPerNight = extraRule && extraAdults ? extraRule.value * extraAdults : 0;
  const extraPersonTotal = round2(extraPerNight * nights);

  const gross = roomTotal + extraPersonTotal;
  let discount = 0;
  const discountLines: { label: string; amount: number }[] = [];
  if (input.ratePlan === "NON_REFUNDABLE") {
    const pct = await getSetting("non_refundable_discount_percent", tx);
    const amt = round2((gross * pct) / 100);
    discount += amt;
    discountLines.push({ label: `Non-refundable rate (−${pct}%)`, amount: amt });
  }
  let offer: typeof offers.$inferSelect | null = null;
  if (input.offerCode) {
    offer = await resolveOffer(input.offerCode, { roomTypeId: input.roomTypeId, checkIn: input.checkIn, nights }, tx);
    const remaining = gross - discount;
    const amt = round2(offer.discountType === "PERCENT" ? (remaining * offer.discountValue) / 100 : Math.min(offer.discountValue, remaining));
    discount += amt;
    discountLines.push({ label: `${offer.name} (${offer.code})`, amount: amt });
  }
  discount = round2(discount);
  const netFactor = gross > 0 ? (gross - discount) / gross : 1;
  const taxLines = roomTaxLines(
    nightly.map((n) => ({ date: n.date, net: round2((n.rate + extraPerNight) * netFactor) })),
    rules,
  );
  const taxTotal = sum(taxLines.map((t) => t.amount));
  const grandTotal = round2(gross - discount + taxTotal);
  const depositPct = await getSetting("deposit_percent", tx);
  const depositRequired = input.ratePlan === "NON_REFUNDABLE" ? grandTotal : round2((grandTotal * depositPct) / 100);

  return {
    roomType: { id: type.id, name: type.name, capacity: type.capacity },
    nights,
    nightly,
    roomTotal,
    extraPersonTotal,
    discountLines,
    discountTotal: discount,
    taxLines,
    taxTotal,
    grandTotal,
    depositRequired,
    offer: offer ? { id: offer.id, code: offer.code, name: offer.name } : null,
  };
}
