import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { and, desc, eq, ilike, ne, or, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { reservations, staff, users, type UserPreferences } from "../db/schema.js";
import { hasPerm, me, permissionsFor, requireAuth, requirePerm, signToken } from "../middleware/auth.js";
import { parseBody, parseQuery, zMobile, zPage } from "../middleware/validate.js";
import { audit } from "../lib/audit.js";
import { numericCode } from "../lib/codes.js";
import { badRequest, conflict, forbidden, notFound, unauthorized } from "../lib/errors.js";
import { notify } from "../lib/notify.js";
import { getSetting } from "../lib/settings.js";

export const authRouter = Router();
export const guestsRouter = Router();

const DEFAULT_PREFS: UserPreferences = {
  emailNotifications: true,
  smsNotifications: false,
  marketing: false,
  preferredChannel: "IN_APP",
};

const zPassword = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(72)
  .regex(/[A-Za-z]/, "Password must contain a letter")
  .regex(/[0-9]/, "Password must contain a number");

const ID_TYPES = ["AADHAAR", "PASSPORT", "DRIVING_LICENCE", "VOTER_ID", "PAN"] as const;

const zIdentity = {
  idType: z.enum(ID_TYPES).optional().nullable(),
  idNumber: z.string().trim().min(4, "ID number looks too short").max(30).optional().nullable(),
};

function checkIdentity(idType?: string | null, idNumber?: string | null) {
  if (!idType && !idNumber) return;
  if (!idType || !idNumber) throw badRequest("Provide both the identity document type and number");
  const n = idNumber.replace(/\s+/g, "").toUpperCase();
  const rules: Record<string, [RegExp, string]> = {
    AADHAAR: [/^\d{12}$/, "An Aadhaar number has 12 digits, e.g. 1234 5678 9012"],
    PASSPORT: [/^[A-Z0-9]{6,9}$/, "A passport number has 6–9 letters or digits, e.g. K1234567"],
    PAN: [/^[A-Z]{5}[0-9]{4}[A-Z]$/, "A PAN has 5 letters, 4 digits and a letter, e.g. ABCDE1234F"],
    DRIVING_LICENCE: [/^[A-Z0-9-]{8,20}$/, "A driving licence number has 8–20 letters or digits, e.g. WB0120190012345"],
    VOTER_ID: [/^[A-Z]{3}[0-9]{7}$/, "A voter ID has 3 letters and 7 digits, e.g. ABC1234567"],
  };
  const [pattern, message] = rules[idType];
  if (!pattern.test(n)) throw badRequest(message, { fields: { idNumber: message } });
}

/** Public shape of a user (never includes secrets). */
export function publicUser(u: typeof users.$inferSelect) {
  return {
    id: u.id,
    fullName: u.fullName,
    email: u.email,
    mobile: u.mobile,
    role: u.roleKey,
    address: u.address,
    city: u.city,
    country: u.country,
    idType: u.idType,
    idNumber: u.idNumber ? `${"•".repeat(Math.max(0, u.idNumber.length - 4))}${u.idNumber.slice(-4)}` : null,
    preferences: u.preferences,
    verificationStatus: u.verificationStatus,
    accountStatus: u.accountStatus,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
  };
}

async function assertUniqueContact(email: string, mobile: string, exceptId?: string) {
  const clash = await db
    .select({ email: users.email, mobile: users.mobile })
    .from(users)
    .where(and(or(eq(users.email, email), eq(users.mobile, mobile)), exceptId ? ne(users.id, exceptId) : undefined));
  if (clash.some((c) => c.email === email)) throw conflict("An account with this email already exists");
  if (clash.some((c) => c.mobile === mobile)) throw conflict("An account with this mobile number already exists");
}

async function issueVerification(userId: string) {
  const codeValue = numericCode(6);
  await db
    .update(users)
    .set({ verificationCode: await bcrypt.hash(codeValue, 8), verificationExpires: new Date(Date.now() + 30 * 60_000) })
    .where(eq(users.id, userId));
  await notify({
    userId,
    eventType: "VERIFICATION",
    title: "Verify your email",
    message: `Your Brass Key verification code is ${codeValue}. It expires in 30 minutes.`,
  });
}

/* ───────────── FR 1.1 Guest Registration ───────────── */

const registerSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your full name").max(80),
  email: z.email("Enter a valid email address").transform((e) => e.toLowerCase().trim()),
  mobile: zMobile,
  password: zPassword,
  address: z.string().trim().max(200).default(""),
  city: z.string().trim().max(60).default(""),
  country: z.string().trim().max(60).default("India"),
  ...zIdentity,
});

authRouter.post("/register", async (req, res) => {
  const body = parseBody(registerSchema, req);
  checkIdentity(body.idType, body.idNumber);
  await assertUniqueContact(body.email, body.mobile);
  const [user] = await db
    .insert(users)
    .values({
      fullName: body.fullName,
      email: body.email,
      mobile: body.mobile,
      passwordHash: await bcrypt.hash(body.password, 10),
      roleKey: "GUEST",
      address: body.address,
      city: body.city,
      country: body.country,
      idType: body.idType ?? null,
      idNumber: body.idNumber?.replace(/\s+/g, "").toUpperCase() ?? null,
      preferences: DEFAULT_PREFS,
    })
    .returning();
  await notify({
    userId: user.id,
    eventType: "REGISTRATION",
    title: "Welcome to The Brass Key",
    message: `Hello ${user.fullName.split(" ")[0]}, your guest account is ready. Your guest ID is ${user.id.slice(0, 8).toUpperCase()}.`,
  });
  await issueVerification(user.id);
  await audit({ actor: { id: user.id, fullName: user.fullName, email: user.email, role: "GUEST", permissions: [] }, action: "REGISTER", entityType: "user", entityId: user.id });
  res.status(201).json({ token: signToken(user.id, user.roleKey), user: publicUser(user), permissions: [] });
});

/* ───────────── FR 1.2 Login & Authentication ───────────── */

const loginSchema = z.object({
  identifier: z.string().trim().min(3, "Enter your email or mobile number"),
  password: z.string().min(1, "Enter your password"),
});

authRouter.post("/login", async (req, res) => {
  const { identifier, password } = parseBody(loginSchema, req);
  const id = identifier.toLowerCase();
  const [user] = await db.select().from(users).where(or(eq(users.email, id), eq(users.mobile, identifier)));
  if (!user) {
    await audit({ action: "LOGIN_FAILED", entityType: "user", newValue: { identifier }, result: "FAILURE" });
    throw unauthorized("Incorrect email/mobile or password");
  }
  if (user.accountStatus === "BLOCKED") throw unauthorized("This account is blocked. Please contact the front desk.");
  if (user.accountStatus === "INACTIVE") throw unauthorized("This account is inactive.");
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    const max = await getSetting("max_failed_logins");
    const failed = user.failedLogins + 1;
    const block = failed >= max && user.roleKey !== "ADMIN";
    await db.update(users).set({ failedLogins: failed, accountStatus: block ? "BLOCKED" : user.accountStatus }).where(eq(users.id, user.id));
    await audit({ action: block ? "ACCOUNT_LOCKED" : "LOGIN_FAILED", entityType: "user", entityId: user.id, result: "FAILURE" });
    throw unauthorized(
      block ? "Too many failed attempts. The account has been blocked." : `Incorrect email/mobile or password (${max - failed} attempts left)`,
    );
  }
  if (user.verificationStatus !== "VERIFIED" && (await getSetting("require_email_verification")) && user.roleKey === "GUEST") {
    throw unauthorized("Please verify your email before signing in");
  }
  const [updated] = await db.update(users).set({ failedLogins: 0, lastLoginAt: new Date() }).where(eq(users.id, user.id)).returning();
  const actor = { id: user.id, fullName: user.fullName, email: user.email, role: user.roleKey, permissions: [] };
  await audit({ actor, action: "LOGIN", entityType: "user", entityId: user.id });
  res.json({ token: signToken(user.id, user.roleKey), user: publicUser(updated), permissions: await permissionsFor(user.roleKey) });
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const [user] = await db.select().from(users).where(eq(users.id, me(req).id));
  res.json({ user: publicUser(user), permissions: me(req).permissions });
});

authRouter.post("/verify", requireAuth, async (req, res) => {
  const { code } = parseBody(z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") }), req);
  const [user] = await db.select().from(users).where(eq(users.id, me(req).id));
  if (user.verificationStatus === "VERIFIED") return res.json({ user: publicUser(user) });
  if (!user.verificationCode || !user.verificationExpires || user.verificationExpires < new Date())
    throw badRequest("The code has expired. Request a new one.");
  if (!(await bcrypt.compare(code, user.verificationCode))) throw badRequest("Incorrect verification code");
  const [updated] = await db
    .update(users)
    .set({ verificationStatus: "VERIFIED", verificationCode: null, verificationExpires: null, updatedAt: new Date() })
    .where(eq(users.id, user.id))
    .returning();
  await audit({ actor: me(req), action: "EMAIL_VERIFIED", entityType: "user", entityId: user.id });
  res.json({ user: publicUser(updated) });
});

authRouter.post("/resend-verification", requireAuth, async (req, res) => {
  await issueVerification(me(req).id);
  res.json({ ok: true });
});

authRouter.post("/change-password", requireAuth, async (req, res) => {
  const body = parseBody(z.object({ currentPassword: z.string().min(1), newPassword: zPassword }), req);
  const [user] = await db.select().from(users).where(eq(users.id, me(req).id));
  if (!(await bcrypt.compare(body.currentPassword, user.passwordHash))) throw badRequest("Current password is incorrect");
  await db.update(users).set({ passwordHash: await bcrypt.hash(body.newPassword, 10), updatedAt: new Date() }).where(eq(users.id, user.id));
  await audit({ actor: me(req), action: "PASSWORD_CHANGED", entityType: "user", entityId: user.id });
  res.json({ ok: true });
});

/* ───────────── FR 1.3 Profile & contact management ───────────── */

const profileSchema = z.object({
  fullName: z.string().trim().min(2).max(80).optional(),
  email: z.email().transform((e) => e.toLowerCase().trim()).optional(),
  mobile: zMobile.optional(),
  address: z.string().trim().max(200).optional(),
  city: z.string().trim().max(60).optional(),
  country: z.string().trim().max(60).optional(),
  ...zIdentity,
  preferences: z
    .object({
      emailNotifications: z.boolean(),
      smsNotifications: z.boolean(),
      marketing: z.boolean(),
      preferredChannel: z.enum(["IN_APP", "EMAIL", "SMS"]),
      pillowType: z.string().max(40).optional(),
      dietary: z.string().max(80).optional(),
      floorPreference: z.string().max(40).optional(),
    })
    .partial()
    .optional(),
});

async function updateProfile(userId: string, body: z.infer<typeof profileSchema>, actor: ReturnType<typeof me>) {
  const [current] = await db.select().from(users).where(eq(users.id, userId));
  if (!current) throw notFound("Guest");
  const email = body.email ?? current.email;
  const mobile = body.mobile ?? current.mobile;
  if (email !== current.email || mobile !== current.mobile) await assertUniqueContact(email, mobile, userId);
  if (body.idType !== undefined || body.idNumber !== undefined) checkIdentity(body.idType, body.idNumber);
  const [updated] = await db
    .update(users)
    .set({
      fullName: body.fullName ?? current.fullName,
      email,
      mobile,
      address: body.address ?? current.address,
      city: body.city ?? current.city,
      country: body.country ?? current.country,
      idType: body.idType !== undefined ? body.idType : current.idType,
      idNumber: body.idNumber !== undefined ? (body.idNumber?.replace(/\s+/g, "").toUpperCase() ?? null) : current.idNumber,
      preferences: { ...current.preferences, ...(body.preferences ?? {}) },
      // Changing the email requires re-verification.
      verificationStatus: email !== current.email ? "PENDING" : current.verificationStatus,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning();
  await audit({
    actor,
    action: "PROFILE_UPDATED",
    entityType: "user",
    entityId: userId,
    oldValue: { fullName: current.fullName, email: current.email, mobile: current.mobile, address: current.address },
    newValue: { fullName: updated.fullName, email: updated.email, mobile: updated.mobile, address: updated.address },
  });
  if (email !== current.email) await issueVerification(userId);
  return updated;
}

authRouter.patch("/profile", requireAuth, async (req, res) => {
  const body = parseBody(profileSchema, req);
  res.json({ user: publicUser(await updateProfile(me(req).id, body, me(req))) });
});

/* ───────────── Staff-facing guest records ───────────── */

guestsRouter.get("/", ...requirePerm("guests.read", "reservations.manage"), async (req, res) => {
  const { page, pageSize, q } = parseQuery(zPage, req);
  const where = and(
    eq(users.roleKey, "GUEST"),
    q ? or(ilike(users.fullName, `%${q}%`), ilike(users.email, `%${q}%`), ilike(users.mobile, `%${q}%`)) : undefined,
  );
  const rows = await db
    .select({
      user: users,
      stays: sql<number>`(select count(*)::int from ${reservations} r where r.guest_id = ${users.id} and r.status in ('CHECKED_IN','CHECKED_OUT'))`,
      upcoming: sql<number>`(select count(*)::int from ${reservations} r where r.guest_id = ${users.id} and r.status = 'CONFIRMED')`,
    })
    .from(users)
    .where(where)
    .orderBy(desc(users.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(users).where(where);
  res.json({ items: rows.map((r) => ({ ...publicUser(r.user), stays: r.stays, upcoming: r.upcoming })), total, page, pageSize });
});

guestsRouter.post("/", ...requirePerm("guests.write"), async (req, res) => {
  const body = parseBody(registerSchema.extend({ password: zPassword.optional() }), req);
  checkIdentity(body.idType, body.idNumber);
  await assertUniqueContact(body.email, body.mobile);
  const tempPassword = body.password ?? `Brass${numericCode(4)}${"key"}`;
  const [user] = await db
    .insert(users)
    .values({
      fullName: body.fullName,
      email: body.email,
      mobile: body.mobile,
      passwordHash: await bcrypt.hash(tempPassword, 10),
      roleKey: "GUEST",
      address: body.address,
      city: body.city,
      country: body.country,
      idType: body.idType ?? null,
      idNumber: body.idNumber?.replace(/\s+/g, "").toUpperCase() ?? null,
      preferences: DEFAULT_PREFS,
    })
    .returning();
  await audit({ actor: me(req), action: "GUEST_CREATED", entityType: "user", entityId: user.id });
  res.status(201).json({ user: publicUser(user), temporaryPassword: body.password ? undefined : tempPassword });
});

guestsRouter.get("/:id", ...requirePerm("guests.read", "reservations.manage"), async (req, res) => {
  const [user] = await db.select().from(users).where(eq(users.id, String(req.params.id)));
  if (!user) throw notFound("Guest");
  const history = await db
    .select({
      id: reservations.id,
      code: reservations.code,
      checkIn: reservations.checkIn,
      checkOut: reservations.checkOut,
      status: reservations.status,
      grandTotal: reservations.grandTotal,
    })
    .from(reservations)
    .where(eq(reservations.guestId, user.id))
    .orderBy(desc(reservations.checkIn));
  const [staffRow] = await db.select().from(staff).where(eq(staff.userId, user.id));
  res.json({ user: publicUser(user), reservations: history, staff: staffRow ?? null });
});

guestsRouter.patch("/:id", ...requirePerm("guests.write"), async (req, res) => {
  const body = parseBody(profileSchema.extend({ accountStatus: z.enum(["ACTIVE", "INACTIVE", "BLOCKED"]).optional() }), req);
  const id = String(req.params.id);
  const [target] = await db.select().from(users).where(eq(users.id, id));
  if (!target) throw notFound("Guest");
  if (target.roleKey !== "GUEST" && !hasPerm(me(req), "staff.manage")) throw forbidden("Only administrators can edit staff accounts");
  const updated = await updateProfile(id, body, me(req));
  if (body.accountStatus && body.accountStatus !== target.accountStatus) {
    if (id === me(req).id) throw badRequest("You cannot change your own account status");
    await db.update(users).set({ accountStatus: body.accountStatus, failedLogins: 0 }).where(eq(users.id, id));
    await audit({ actor: me(req), action: "ACCOUNT_STATUS_CHANGED", entityType: "user", entityId: id, oldValue: target.accountStatus, newValue: body.accountStatus });
    updated.accountStatus = body.accountStatus;
  }
  res.json({ user: publicUser(updated) });
});
