import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { and, asc, desc, eq, gte, lte, ne, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { chargeRules, offers, roles, roomTypes, shifts, staff, users } from "../db/schema.js";
import { invalidateRoleCache, me, requirePerm } from "../middleware/auth.js";
import { parseBody, parseQuery, zDate, zMobile, zMoney } from "../middleware/validate.js";
import { audit } from "../lib/audit.js";
import { today } from "../lib/dates.js";
import { badRequest, conflict, notFound, unprocessable } from "../lib/errors.js";
import { notifyRoles } from "../lib/notify.js";
import { ALL_PERMISSIONS, MANDATORY_ADMIN_PERMISSIONS, PERMISSIONS } from "../lib/permissions.js";
import { publicUser } from "./auth.js";

export const staffRouter = Router();
export const rolesRouter = Router();
export const offersRouter = Router();
export const chargesRouter = Router();

/* ═════════════ Staff & shifts (FR 1.21) ═════════════ */

const DEPARTMENTS = ["FRONT_OFFICE", "HOUSEKEEPING", "FOOD_BEVERAGE", "MAINTENANCE", "MANAGEMENT"] as const;
const STAFF_ROLES = ["RECEPTIONIST", "HOUSEKEEPING", "RESTAURANT", "MAINTENANCE", "MANAGER", "ADMIN"] as const;
const SHIFT_TIMES: Record<string, [string, string]> = { MORNING: ["06:00", "14:00"], EVENING: ["14:00", "22:00"], NIGHT: ["22:00", "06:00"] };

staffRouter.get("/", ...requirePerm("staff.manage"), async (_req, res) => {
  const rows = await db
    .select({ s: staff, u: users })
    .from(staff)
    .innerJoin(users, eq(users.id, staff.userId))
    .orderBy(asc(staff.department), asc(users.fullName));
  const todays = await db.select().from(shifts).where(eq(shifts.dutyDate, today()));
  res.json({
    items: rows.map((r) => ({ ...r.s, user: publicUser(r.u), todayShift: todays.find((t) => t.staffId === r.s.id) ?? null })),
    departments: DEPARTMENTS,
    roles: STAFF_ROLES,
  });
});

const staffSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  email: z.email().transform((e) => e.toLowerCase()),
  mobile: zMobile,
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
  role: z.enum(STAFF_ROLES),
  department: z.enum(DEPARTMENTS),
  designation: z.string().trim().min(2).max(60),
  joinedOn: zDate.default(today()),
});

staffRouter.post("/", ...requirePerm("staff.manage"), async (req, res) => {
  const body = parseBody(staffSchema, req);
  if (body.role === "ADMIN" && me(req).role !== "ADMIN") throw badRequest("Only administrators can create administrator accounts");
  const clash = await db.select().from(users).where(sql`${users.email} = ${body.email} or ${users.mobile} = ${body.mobile}`);
  if (clash.length) throw conflict("Duplicate staff: a user with this email or mobile already exists");
  const result = await db.transaction(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({
        fullName: body.fullName,
        email: body.email,
        mobile: body.mobile,
        passwordHash: await bcrypt.hash(body.password, 10),
        roleKey: body.role,
        verificationStatus: "VERIFIED",
        preferences: { emailNotifications: false, smsNotifications: false, marketing: false, preferredChannel: "IN_APP" },
      })
      .returning();
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int + 101` }).from(staff);
    const [s] = await tx
      .insert(staff)
      .values({ userId: u.id, employeeCode: `BK-E${n}`, department: body.department, designation: body.designation, joinedOn: body.joinedOn })
      .returning();
    await audit({ actor: me(req), action: "STAFF_CREATED", entityType: "staff", entityId: s.id, newValue: { ...s, role: body.role } }, tx);
    return { ...s, user: publicUser(u) };
  });
  res.status(201).json(result);
});

staffRouter.patch("/:id", ...requirePerm("staff.manage"), async (req, res) => {
  const id = String(req.params.id);
  const body = parseBody(
    z.object({ department: z.enum(DEPARTMENTS), designation: z.string().trim().min(2).max(60), status: z.enum(["ACTIVE", "ON_LEAVE", "INACTIVE"]), mobile: zMobile }).partial(),
    req,
  );
  const [s] = await db.select().from(staff).where(eq(staff.id, id));
  if (!s) throw notFound("Staff member");
  if (s.userId === me(req).id && body.status && body.status !== "ACTIVE") throw badRequest("You cannot deactivate yourself");
  const row = await db.transaction(async (tx) => {
    const { mobile, ...rest } = body;
    const [u] = await tx.update(staff).set({ ...rest, updatedAt: new Date() }).where(eq(staff.id, id)).returning();
    if (mobile) {
      const [dupe] = await tx.select().from(users).where(and(eq(users.mobile, mobile), ne(users.id, s.userId)));
      if (dupe) throw conflict("Another user already uses this mobile number");
      await tx.update(users).set({ mobile }).where(eq(users.id, s.userId));
    }
    if (body.status) await tx.update(users).set({ accountStatus: body.status === "INACTIVE" ? "INACTIVE" : "ACTIVE" }).where(eq(users.id, s.userId));
    await audit({ actor: me(req), action: "STAFF_UPDATED", entityType: "staff", entityId: id, oldValue: s, newValue: u }, tx);
    return u;
  });
  res.json(row);
});

staffRouter.get("/shifts", ...requirePerm("staff.manage"), async (req, res) => {
  const q = parseQuery(z.object({ from: zDate.default(today()), to: zDate.optional() }), req);
  const to = q.to ?? q.from;
  const rows = await db
    .select({ sh: shifts, name: users.fullName, department: staff.department, designation: staff.designation })
    .from(shifts)
    .innerJoin(staff, eq(staff.id, shifts.staffId))
    .innerJoin(users, eq(users.id, staff.userId))
    .where(and(gte(shifts.dutyDate, q.from), lte(shifts.dutyDate, to)))
    .orderBy(asc(shifts.dutyDate), asc(shifts.startTime), asc(users.fullName));
  res.json({ items: rows.map((r) => ({ ...r.sh, staffName: r.name, department: r.department, designation: r.designation })) });
});

staffRouter.post("/shifts", ...requirePerm("staff.manage"), async (req, res) => {
  const body = parseBody(
    z.object({ staffId: z.uuid(), dutyDate: zDate, shiftType: z.enum(["MORNING", "EVENING", "NIGHT"]), notes: z.string().trim().max(200).default("") }),
    req,
  );
  const [s] = await db.select().from(staff).where(eq(staff.id, body.staffId));
  if (!s) throw notFound("Staff member");
  if (s.status === "INACTIVE") throw unprocessable("Inactive staff cannot be rostered");
  if (body.dutyDate < today()) throw badRequest("Shifts cannot be scheduled in the past");
  const [existing] = await db.select().from(shifts).where(and(eq(shifts.staffId, body.staffId), eq(shifts.dutyDate, body.dutyDate)));
  if (existing) throw conflict(`Conflicting assignment: already rostered for the ${existing.shiftType.toLowerCase()} shift on ${body.dutyDate}`);
  const [start, end] = SHIFT_TIMES[body.shiftType];
  const [row] = await db.insert(shifts).values({ ...body, startTime: start, endTime: end }).returning();
  await audit({ actor: me(req), action: "SHIFT_ASSIGNED", entityType: "shift", entityId: row.id, newValue: row });
  res.status(201).json(row);
});

staffRouter.patch("/shifts/:id", ...requirePerm("staff.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const body = parseBody(z.object({ attendance: z.enum(["SCHEDULED", "PRESENT", "ABSENT", "LEAVE"]).optional(), notes: z.string().trim().max(200).optional() }), req);
  const [old] = await db.select().from(shifts).where(eq(shifts.id, id));
  if (!old) throw notFound("Shift");
  if (body.attendance && ["PRESENT", "ABSENT"].includes(body.attendance) && old.dutyDate > today()) throw badRequest("Attendance can only be marked on or after the duty date");
  const [row] = await db.update(shifts).set(body).where(eq(shifts.id, id)).returning();
  await audit({ actor: me(req), action: "SHIFT_UPDATED", entityType: "shift", entityId: id, oldValue: old, newValue: row });
  res.json(row);
});

staffRouter.delete("/shifts/:id", ...requirePerm("staff.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const [row] = await db.delete(shifts).where(eq(shifts.id, id)).returning();
  if (!row) throw notFound("Shift");
  await audit({ actor: me(req), action: "SHIFT_REMOVED", entityType: "shift", entityId: id, oldValue: row });
  res.json({ ok: true });
});

/* ═════════════ Roles & permissions (FR 1.22) ═════════════ */

rolesRouter.get("/", ...requirePerm("roles.manage"), async (_req, res) => {
  const rows = await db.select().from(roles).orderBy(asc(roles.name));
  const counts = await db.select({ role: users.roleKey, n: sql<number>`count(*)::int` }).from(users).groupBy(users.roleKey);
  res.json({
    items: rows.map((r) => ({ ...r, userCount: counts.find((c) => c.role === r.key)?.n ?? 0 })),
    permissions: Object.entries(PERMISSIONS).map(([key, description]) => ({ key, description })),
    mandatory: { ADMIN: MANDATORY_ADMIN_PERMISSIONS },
  });
});

rolesRouter.put("/:key", ...requirePerm("roles.manage"), async (req, res) => {
  const key = String(req.params.key);
  const body = parseBody(z.object({ permissions: z.array(z.string()), description: z.string().trim().max(200).optional() }), req);
  const [role] = await db.select().from(roles).where(eq(roles.key, key));
  if (!role) throw notFound("Role");
  const invalid = body.permissions.filter((p) => !ALL_PERMISSIONS.includes(p as never));
  if (invalid.length) throw badRequest(`Unknown permission: ${invalid.join(", ")}`);
  if (key === "GUEST" && body.permissions.length) throw unprocessable("Conflicting permissions: the Guest role cannot hold staff permissions");
  if (key === "ADMIN") {
    const missing = MANDATORY_ADMIN_PERMISSIONS.filter((p) => !body.permissions.includes(p));
    if (missing.length) throw unprocessable(`Mandatory access cannot be removed from Administrator: ${missing.join(", ")}`);
  }
  const perms = [...new Set(body.permissions)].sort();
  const [row] = await db.update(roles).set({ permissions: perms, description: body.description ?? role.description, updatedAt: new Date() }).where(eq(roles.key, key)).returning();
  invalidateRoleCache();
  await audit({ actor: me(req), action: "ROLE_PERMISSIONS_UPDATED", entityType: "role", entityId: key, oldValue: role.permissions, newValue: perms });
  res.json(row);
});

rolesRouter.get("/users", ...requirePerm("roles.manage"), async (_req, res) => {
  const rows = await db.select().from(users).where(ne(users.roleKey, "GUEST")).orderBy(asc(users.fullName));
  res.json({ items: rows.map(publicUser) });
});

rolesRouter.post("/assign", ...requirePerm("roles.manage"), async (req, res) => {
  const body = parseBody(z.object({ userId: z.uuid(), role: z.string() }), req);
  const [role] = await db.select().from(roles).where(eq(roles.key, body.role));
  if (!role) throw badRequest("Invalid role");
  const [user] = await db.select().from(users).where(eq(users.id, body.userId));
  if (!user) throw notFound("User");
  if (user.id === me(req).id) throw unprocessable("You cannot change your own role");
  if (user.roleKey === "ADMIN" && body.role !== "ADMIN") {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.roleKey, "ADMIN"), eq(users.accountStatus, "ACTIVE")));
    if (n <= 1) throw unprocessable("Mandatory access: the last active administrator cannot be demoted");
  }
  if (body.role !== "GUEST") {
    const [s] = await db.select().from(staff).where(eq(staff.userId, user.id));
    if (!s) throw unprocessable("Create a staff profile for this person before giving them a staff role");
  }
  const [row] = await db.update(users).set({ roleKey: body.role, updatedAt: new Date() }).where(eq(users.id, user.id)).returning();
  await audit({ actor: me(req), action: "ROLE_ASSIGNED", entityType: "user", entityId: user.id, oldValue: user.roleKey, newValue: body.role });
  res.json(publicUser(row));
});

/* ═════════════ Offers & packages (FR 1.23) ═════════════ */

offersRouter.get("/", async (_req, res) => {
  const d = today();
  const rows = await db
    .select()
    .from(offers)
    .where(and(eq(offers.active, true), gte(offers.validTo, d)))
    .orderBy(asc(offers.validFrom));
  res.json({ items: rows.filter((o) => o.usageLimit == null || o.usedCount < o.usageLimit) });
});

offersRouter.get("/all", ...requirePerm("offers.manage"), async (_req, res) => {
  const rows = await db.select().from(offers).orderBy(desc(offers.createdAt));
  const types = await db.select({ id: roomTypes.id, name: roomTypes.name }).from(roomTypes);
  res.json({ items: rows, roomTypes: types });
});

const offerSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,16}$/, "Code: 3-16 letters/digits"),
    name: z.string().trim().min(3).max(80),
    description: z.string().trim().max(500).default(""),
    offerType: z.enum(["PROMO", "ROOM_PACKAGE", "MEAL_PACKAGE", "CORPORATE", "SEASONAL"]),
    discountType: z.enum(["PERCENT", "FIXED"]),
    discountValue: zMoney.refine((v) => v > 0, "Discount must be positive"),
    validFrom: zDate,
    validTo: zDate,
    minNights: z.coerce.number().int().min(1).max(30).default(1),
    eligibleRoomTypeIds: z.array(z.coerce.number().int()).default([]),
    usageLimit: z.coerce.number().int().min(1).nullable().optional(),
    inclusions: z.string().trim().max(300).default(""),
    image: z.url().nullable().optional(),
    active: z.boolean().default(true),
  })
  .refine((o) => o.validTo >= o.validFrom, { message: "Invalid dates: end must be on or after start", path: ["validTo"] })
  .refine((o) => o.discountType !== "PERCENT" || o.discountValue <= 90, { message: "Percentage discount cannot exceed 90%", path: ["discountValue"] });

async function assertNoOfferConflict(o: z.infer<typeof offerSchema>, exceptId?: number) {
  if (!o.active || o.offerType !== "SEASONAL") return;
  // Two active seasonal discounts on the same room types and dates would stack ambiguously.
  const rows = await db
    .select()
    .from(offers)
    .where(and(eq(offers.active, true), eq(offers.offerType, "SEASONAL"), lte(offers.validFrom, o.validTo), gte(offers.validTo, o.validFrom), exceptId ? ne(offers.id, exceptId) : undefined));
  const clash = rows.find(
    (r) => !r.eligibleRoomTypeIds.length || !o.eligibleRoomTypeIds.length || r.eligibleRoomTypeIds.some((id) => o.eligibleRoomTypeIds.includes(id)),
  );
  if (clash) throw conflict(`Overlapping rules: seasonal offer ${clash.code} already covers these dates and rooms`);
}

offersRouter.post("/", ...requirePerm("offers.manage"), async (req, res) => {
  const body = parseBody(offerSchema, req);
  await assertNoOfferConflict(body);
  const [row] = await db.insert(offers).values({ ...body, usageLimit: body.usageLimit ?? null, image: body.image ?? null }).returning();
  if (row.active && row.validTo >= today()) {
    await notifyRoles(["GUEST"], { eventType: "OFFER", title: `New offer: ${row.name}`, message: `${row.description} Use code ${row.code}.`, relatedType: "offer", relatedId: String(row.id) });
  }
  await audit({ actor: me(req), action: "OFFER_CREATED", entityType: "offer", entityId: row.id, newValue: row });
  res.status(201).json(row);
});

offersRouter.patch("/:id", ...requirePerm("offers.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const [old] = await db.select().from(offers).where(eq(offers.id, id));
  if (!old) throw notFound("Offer");
  const merged = { ...old, ...req.body };
  const body = parseBody(offerSchema, { body: merged } as never);
  await assertNoOfferConflict(body, id);
  const [row] = await db.update(offers).set({ ...body, usageLimit: body.usageLimit ?? null, image: body.image ?? null, updatedAt: new Date() }).where(eq(offers.id, id)).returning();
  await audit({ actor: me(req), action: "OFFER_UPDATED", entityType: "offer", entityId: id, oldValue: old, newValue: row });
  res.json(row);
});

offersRouter.post("/validate", async (req, res) => {
  const body = parseBody(z.object({ code: z.string().trim().min(1), roomTypeId: z.coerce.number().int(), checkIn: zDate, nights: z.coerce.number().int().min(1) }), req);
  const { resolveOffer } = await import("../lib/pricing.js");
  const offer = await resolveOffer(body.code, body);
  res.json({ valid: true, offer: { code: offer.code, name: offer.name, discountType: offer.discountType, discountValue: offer.discountValue } });
});

/* ═════════════ Taxes & charges (FR 1.29) ═════════════ */

chargesRouter.get("/", ...requirePerm("charges.manage", "billing.manage"), async (_req, res) => {
  res.json({ items: await db.select().from(chargeRules).orderBy(asc(chargeRules.chargeType), asc(chargeRules.code), asc(chargeRules.validFrom)) });
});

const chargeSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,20}$/),
    name: z.string().trim().min(2).max(80),
    chargeType: z.enum(["TAX", "SERVICE_CHARGE", "CONVENIENCE_FEE", "EXTRA_PERSON", "EARLY_CHECKIN", "LATE_CHECKOUT"]),
    calc: z.enum(["PERCENT", "FIXED"]),
    value: zMoney.refine((v) => v > 0, "Value must be positive"),
    appliesTo: z.enum(["ROOM", "FOOD", "SERVICE", "ALL"]),
    minBase: zMoney.nullable().optional(),
    maxBase: zMoney.nullable().optional(),
    validFrom: zDate,
    validTo: zDate.nullable().optional(),
    active: z.boolean().default(true),
  })
  .refine((c) => c.calc !== "PERCENT" || c.value <= 50, { message: "Invalid rate: percentage cannot exceed 50%", path: ["value"] })
  .refine((c) => !c.validTo || c.validTo >= c.validFrom, { message: "Valid-to must be on or after valid-from", path: ["validTo"] })
  .refine((c) => c.minBase == null || c.maxBase == null || c.maxBase > c.minBase, { message: "Slab upper bound must exceed lower bound", path: ["maxBase"] });

async function assertNoChargeOverlap(c: z.infer<typeof chargeSchema>, exceptId?: number) {
  if (!c.active) return;
  const rows = await db.select().from(chargeRules).where(and(eq(chargeRules.code, c.code), eq(chargeRules.active, true), exceptId ? ne(chargeRules.id, exceptId) : undefined));
  const end = c.validTo ?? "9999-12-31";
  const clash = rows.find((r) => r.validFrom <= end && (r.validTo ?? "9999-12-31") >= c.validFrom);
  if (clash) throw conflict(`Overlapping validity period with ${clash.name} (${clash.validFrom} → ${clash.validTo ?? "open"})`);
  if (["EXTRA_PERSON", "LATE_CHECKOUT", "EARLY_CHECKIN"].includes(c.chargeType)) {
    const same = await db.select().from(chargeRules).where(and(eq(chargeRules.chargeType, c.chargeType), eq(chargeRules.active, true), exceptId ? ne(chargeRules.id, exceptId) : undefined));
    const overlap = same.find((r) => r.validFrom <= end && (r.validTo ?? "9999-12-31") >= c.validFrom);
    if (overlap) throw conflict(`Conflicting applicability: ${overlap.name} already defines this charge for the period`);
  }
}

chargesRouter.post("/", ...requirePerm("charges.manage"), async (req, res) => {
  const body = parseBody(chargeSchema, req);
  await assertNoChargeOverlap(body);
  const [row] = await db.insert(chargeRules).values({ ...body, minBase: body.minBase ?? null, maxBase: body.maxBase ?? null, validTo: body.validTo ?? null }).returning();
  await audit({ actor: me(req), action: "CHARGE_RULE_CREATED", entityType: "charge_rule", entityId: row.id, newValue: row });
  res.status(201).json(row);
});

chargesRouter.patch("/:id", ...requirePerm("charges.manage"), async (req, res) => {
  const id = Number(req.params.id);
  const [old] = await db.select().from(chargeRules).where(eq(chargeRules.id, id));
  if (!old) throw notFound("Charge rule");
  const body = parseBody(chargeSchema, { body: { ...old, ...req.body } } as never);
  await assertNoChargeOverlap(body, id);
  const [row] = await db.update(chargeRules).set({ ...body, minBase: body.minBase ?? null, maxBase: body.maxBase ?? null, validTo: body.validTo ?? null, updatedAt: new Date() }).where(eq(chargeRules.id, id)).returning();
  await audit({ actor: me(req), action: "CHARGE_RULE_UPDATED", entityType: "charge_rule", entityId: id, oldValue: old, newValue: row });
  res.json(row);
});
