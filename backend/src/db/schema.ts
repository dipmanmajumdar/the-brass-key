/**
 * The Brass Key — database schema.
 * Each group maps to a data store from the project's data dictionary (D1–D14).
 */
import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  integer,
  serial,
  bigserial,
  boolean,
  numeric,
  date,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

const money = (name: string) => numeric(name, { precision: 12, scale: 2, mode: "number" });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () => ts("updated_at").notNull().defaultNow();

/* ───────────── D10 Staff & Role Data ───────────── */

export const roles = pgTable("roles", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  permissions: text("permissions").array().notNull().default(sql`'{}'::text[]`),
  isSystem: boolean("is_system").notNull().default(true),
  updatedAt: updatedAt(),
});

/* ───────────── D1 Guest & User Data ───────────── */

export type UserPreferences = {
  emailNotifications: boolean;
  smsNotifications: boolean;
  marketing: boolean;
  preferredChannel: "IN_APP" | "EMAIL" | "SMS";
  pillowType?: string;
  dietary?: string;
  floorPreference?: string;
};

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fullName: text("full_name").notNull(),
    email: text("email").notNull(),
    mobile: text("mobile").notNull(),
    passwordHash: text("password_hash").notNull(),
    roleKey: text("role_key").notNull().references(() => roles.key),
    address: text("address").notNull().default(""),
    city: text("city").notNull().default(""),
    country: text("country").notNull().default("India"),
    idType: text("id_type"),
    idNumber: text("id_number"),
    preferences: jsonb("preferences").$type<UserPreferences>().notNull(),
    verificationStatus: text("verification_status").notNull().default("PENDING"), // PENDING | VERIFIED
    verificationCode: text("verification_code"),
    verificationExpires: ts("verification_expires"),
    accountStatus: text("account_status").notNull().default("ACTIVE"), // ACTIVE | INACTIVE | BLOCKED
    failedLogins: integer("failed_logins").notNull().default(0),
    lastLoginAt: ts("last_login_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email), uniqueIndex("users_mobile_uq").on(t.mobile)],
);

export const staff = pgTable("staff", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().unique().references(() => users.id),
  employeeCode: text("employee_code").notNull().unique(),
  department: text("department").notNull(), // FRONT_OFFICE | HOUSEKEEPING | FOOD_BEVERAGE | MAINTENANCE | MANAGEMENT
  designation: text("designation").notNull(),
  status: text("status").notNull().default("ACTIVE"), // ACTIVE | ON_LEAVE | INACTIVE
  joinedOn: date("joined_on", { mode: "string" }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const shifts = pgTable(
  "shifts",
  {
    id: serial("id").primaryKey(),
    staffId: uuid("staff_id").notNull().references(() => staff.id, { onDelete: "cascade" }),
    dutyDate: date("duty_date", { mode: "string" }).notNull(),
    shiftType: text("shift_type").notNull(), // MORNING | EVENING | NIGHT
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    attendance: text("attendance").notNull().default("SCHEDULED"), // SCHEDULED | PRESENT | ABSENT | LEAVE
    notes: text("notes").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("shifts_staff_date_uq").on(t.staffId, t.dutyDate)],
);

/* ───────────── D2 Room & Rate Data ───────────── */

export const roomTypes = pgTable("room_types", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  tagline: text("tagline").notNull().default(""),
  description: text("description").notNull().default(""),
  baseRate: money("base_rate").notNull(),
  capacity: integer("capacity").notNull(),
  bedType: text("bed_type").notNull(),
  sizeSqm: integer("size_sqm").notNull(),
  view: text("view").notNull().default(""),
  amenities: text("amenities").array().notNull().default(sql`'{}'::text[]`),
  images: text("images").array().notNull().default(sql`'{}'::text[]`),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const seasonalRates = pgTable("seasonal_rates", {
  id: serial("id").primaryKey(),
  roomTypeId: integer("room_type_id").notNull().references(() => roomTypes.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }).notNull(), // inclusive
  rate: money("rate").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const rooms = pgTable("rooms", {
  id: serial("id").primaryKey(),
  number: text("number").notNull().unique(),
  floor: integer("floor").notNull(),
  roomTypeId: integer("room_type_id").notNull().references(() => roomTypes.id),
  // VACANT | RESERVED | OCCUPIED | CLEANING | INSPECTED | OUT_OF_SERVICE | BLOCKED
  status: text("status").notNull().default("VACANT"),
  active: boolean("active").notNull().default(true),
  notes: text("notes").notNull().default(""),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const roomStatusHistory = pgTable("room_status_history", {
  id: serial("id").primaryKey(),
  roomId: integer("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
  fromStatus: text("from_status").notNull(),
  toStatus: text("to_status").notNull(),
  reason: text("reason").notNull().default(""),
  changedBy: uuid("changed_by").references(() => users.id),
  createdAt: createdAt(),
});

export const roomBlocks = pgTable("room_blocks", {
  id: serial("id").primaryKey(),
  roomId: integer("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
  blockType: text("block_type").notNull(), // MAINTENANCE | HOUSEKEEPING | VIP | ADMINISTRATIVE
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }).notNull(), // exclusive (like check-out)
  reason: text("reason").notNull(),
  notes: text("notes").notNull().default(""),
  active: boolean("active").notNull().default(true),
  createdBy: uuid("created_by").references(() => users.id),
  releasedAt: ts("released_at"),
  createdAt: createdAt(),
});

/* ───────────── D12 Promotion & Package Data ───────────── */

export const offers = pgTable("offers", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  offerType: text("offer_type").notNull(), // PROMO | ROOM_PACKAGE | MEAL_PACKAGE | CORPORATE | SEASONAL
  discountType: text("discount_type").notNull(), // PERCENT | FIXED
  discountValue: money("discount_value").notNull(),
  validFrom: date("valid_from", { mode: "string" }).notNull(),
  validTo: date("valid_to", { mode: "string" }).notNull(),
  minNights: integer("min_nights").notNull().default(1),
  eligibleRoomTypeIds: integer("eligible_room_type_ids").array().notNull().default(sql`'{}'::int[]`),
  usageLimit: integer("usage_limit"),
  usedCount: integer("used_count").notNull().default(0),
  inclusions: text("inclusions").notNull().default(""),
  image: text("image"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ───────────── D3 Reservation Data ───────────── */

export type NightlyRate = { date: string; rate: number; label: string };

export const reservations = pgTable(
  "reservations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    guestId: uuid("guest_id").notNull().references(() => users.id),
    roomTypeId: integer("room_type_id").notNull().references(() => roomTypes.id),
    roomId: integer("room_id").references(() => rooms.id),
    checkIn: date("check_in", { mode: "string" }).notNull(),
    checkOut: date("check_out", { mode: "string" }).notNull(),
    nights: integer("nights").notNull(),
    adults: integer("adults").notNull(),
    children: integer("children").notNull().default(0),
    ratePlan: text("rate_plan").notNull(), // FLEXIBLE | NON_REFUNDABLE
    offerId: integer("offer_id").references(() => offers.id),
    specialRequests: text("special_requests").notNull().default(""),
    nightly: jsonb("nightly").$type<NightlyRate[]>().notNull(),
    roomTotal: money("room_total").notNull(),
    extraPersonTotal: money("extra_person_total").notNull().default(0),
    discountTotal: money("discount_total").notNull().default(0),
    taxTotal: money("tax_total").notNull().default(0),
    grandTotal: money("grand_total").notNull(),
    depositRequired: money("deposit_required").notNull().default(0),
    depositPaid: money("deposit_paid").notNull().default(0),
    depositPreference: text("deposit_preference").notNull().default("PAY_AT_HOTEL"), // PAY_NOW | PAY_AT_HOTEL
    status: text("status").notNull().default("CONFIRMED"), // CONFIRMED | CHECKED_IN | CHECKED_OUT | CANCELLED | NO_SHOW
    source: text("source").notNull().default("ONLINE"), // ONLINE | FRONT_DESK | WALK_IN
    cancellationReason: text("cancellation_reason"),
    cancellationFee: money("cancellation_fee").notNull().default(0),
    cancelledAt: ts("cancelled_at"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("reservations_dates_idx").on(t.checkIn, t.checkOut), index("reservations_guest_idx").on(t.guestId)],
);

export const reservationHistory = pgTable("reservation_history", {
  id: serial("id").primaryKey(),
  reservationId: uuid("reservation_id").notNull().references(() => reservations.id, { onDelete: "cascade" }),
  action: text("action").notNull(), // CREATED | MODIFIED | CANCELLED | ROOM_ASSIGNED | CHECKED_IN | CHECKED_OUT | NO_SHOW
  previous: jsonb("previous"),
  next: jsonb("next"),
  reason: text("reason").notNull().default(""),
  actorId: uuid("actor_id").references(() => users.id),
  createdAt: createdAt(),
});

/* ───────────── D4 Stay & Occupancy Data ───────────── */

export const stays = pgTable("stays", {
  id: uuid("id").primaryKey().defaultRandom(),
  reservationId: uuid("reservation_id").notNull().unique().references(() => reservations.id),
  guestId: uuid("guest_id").notNull().references(() => users.id),
  roomId: integer("room_id").notNull().references(() => rooms.id),
  checkInAt: ts("check_in_at").notNull().defaultNow(),
  expectedCheckOut: date("expected_check_out", { mode: "string" }).notNull(),
  checkOutAt: ts("check_out_at"),
  adults: integer("adults").notNull(),
  children: integer("children").notNull().default(0),
  status: text("status").notNull().default("ACTIVE"), // ACTIVE | COMPLETED
  idVerified: text("id_verified").notNull(), // e.g. "Passport • X1234567"
  remarks: text("remarks").notNull().default(""),
  checkedInBy: uuid("checked_in_by").references(() => users.id),
  checkedOutBy: uuid("checked_out_by").references(() => users.id),
  createdAt: createdAt(),
});

/* ───────────── D6 Billing & Payment Data ───────────── */

export const folioCharges = pgTable(
  "folio_charges",
  {
    id: serial("id").primaryKey(),
    stayId: uuid("stay_id").notNull().references(() => stays.id, { onDelete: "cascade" }),
    category: text("category").notNull(), // FOOD | SERVICE | EXTRA | ADJUSTMENT
    description: text("description").notNull(),
    quantity: integer("quantity").notNull().default(1),
    unitPrice: money("unit_price").notNull(),
    amount: money("amount").notNull(),
    sourceType: text("source_type"), // ORDER | SERVICE_REQUEST | MANUAL
    sourceId: text("source_id"),
    voided: boolean("voided").notNull().default(false),
    postedBy: uuid("posted_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("folio_source_uq").on(t.sourceType, t.sourceId)],
);

export type InvoiceLine = {
  category: string;
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
};
export type TaxLine = { code: string; name: string; rate: number; calc: string; base: number; amount: number };

export const invoices = pgTable("invoices", {
  id: uuid("id").primaryKey().defaultRandom(),
  number: text("number").notNull().unique(),
  stayId: uuid("stay_id").notNull().unique().references(() => stays.id),
  reservationId: uuid("reservation_id").notNull().references(() => reservations.id),
  guestId: uuid("guest_id").notNull().references(() => users.id),
  lines: jsonb("lines").$type<InvoiceLine[]>().notNull(),
  taxLines: jsonb("tax_lines").$type<TaxLine[]>().notNull(),
  subtotal: money("subtotal").notNull(),
  discount: money("discount").notNull().default(0),
  taxTotal: money("tax_total").notNull(),
  total: money("total").notNull(),
  amountPaid: money("amount_paid").notNull().default(0),
  amountRefunded: money("amount_refunded").notNull().default(0),
  balance: money("balance").notNull(),
  status: text("status").notNull().default("DRAFT"), // DRAFT | ISSUED | PAID
  issuedAt: ts("issued_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const payments = pgTable("payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  reference: text("reference").notNull().unique(),
  reservationId: uuid("reservation_id").references(() => reservations.id),
  invoiceId: uuid("invoice_id").references(() => invoices.id),
  orderId: integer("order_id"),
  guestId: uuid("guest_id").references(() => users.id),
  purpose: text("purpose").notNull(), // DEPOSIT | INVOICE | ORDER
  amount: money("amount").notNull(),
  method: text("method").notNull(), // CARD | UPI | CASH | NET_BANKING
  instrument: text("instrument").notNull().default(""), // masked, e.g. "Visa •• 4242"
  status: text("status").notNull(), // SUCCESS | FAILED
  gatewayRef: text("gateway_ref"),
  failureReason: text("failure_reason"),
  idempotencyKey: text("idempotency_key").unique(),
  refundedAmount: money("refunded_amount").notNull().default(0),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
});

export const refunds = pgTable("refunds", {
  id: uuid("id").primaryKey().defaultRandom(),
  reference: text("reference").notNull().unique(),
  paymentId: uuid("payment_id").notNull().references(() => payments.id),
  reservationId: uuid("reservation_id").references(() => reservations.id),
  amount: money("amount").notNull(),
  refundType: text("refund_type").notNull(), // CANCELLATION | OVERPAYMENT | FAILED_TRANSACTION | ADJUSTMENT
  reason: text("reason").notNull(),
  status: text("status").notNull().default("PENDING"), // PENDING | PROCESSED | REJECTED
  gatewayRef: text("gateway_ref"),
  requestedBy: uuid("requested_by").references(() => users.id),
  decidedBy: uuid("decided_by").references(() => users.id),
  decisionNote: text("decision_note"),
  processedAt: ts("processed_at"),
  createdAt: createdAt(),
});

/* ───────────── D5 Housekeeping Data ───────────── */

export const housekeepingTasks = pgTable("housekeeping_tasks", {
  id: serial("id").primaryKey(),
  roomId: integer("room_id").notNull().references(() => rooms.id),
  taskType: text("task_type").notNull(), // CLEANING | LINEN_CHANGE | INSPECTION | TURN_DOWN | SPECIAL_PREPARATION | DEEP_CLEAN
  priority: text("priority").notNull().default("NORMAL"), // LOW | NORMAL | HIGH | URGENT
  assignedTo: uuid("assigned_to").references(() => users.id),
  status: text("status").notNull().default("PENDING"), // PENDING | IN_PROGRESS | DONE | INSPECTED | CANCELLED
  dueAt: ts("due_at"),
  startedAt: ts("started_at"),
  completedAt: ts("completed_at"),
  inspectionResult: text("inspection_result"), // PASS | FAIL
  inspectedBy: uuid("inspected_by").references(() => users.id),
  notes: text("notes").notNull().default(""),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ───────────── D7 Service & Restaurant Data ───────────── */

export const serviceRequests = pgTable("service_requests", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  stayId: uuid("stay_id").notNull().references(() => stays.id),
  guestId: uuid("guest_id").notNull().references(() => users.id),
  roomId: integer("room_id").notNull().references(() => rooms.id),
  requestType: text("request_type").notNull(),
  department: text("department").notNull(),
  description: text("description").notNull().default(""),
  priority: text("priority").notNull().default("NORMAL"),
  preferredTime: ts("preferred_time"),
  assignedTo: uuid("assigned_to").references(() => users.id),
  status: text("status").notNull().default("OPEN"), // OPEN | ASSIGNED | IN_PROGRESS | COMPLETED | CANCELLED
  charge: money("charge").notNull().default(0),
  resolutionNote: text("resolution_note").notNull().default(""),
  completedAt: ts("completed_at"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const menuItems = pgTable("menu_items", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  category: text("category").notNull(), // BREAKFAST | STARTERS | MAINS | DESSERTS | BEVERAGES
  description: text("description").notNull().default(""),
  price: money("price").notNull(),
  vegetarian: boolean("vegetarian").notNull().default(false),
  available: boolean("available").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const orders = pgTable("orders", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  orderType: text("order_type").notNull(), // DINE_IN | ROOM_SERVICE
  tableNumber: text("table_number"),
  stayId: uuid("stay_id").references(() => stays.id),
  roomId: integer("room_id").references(() => rooms.id),
  guestName: text("guest_name").notNull().default(""),
  subtotal: money("subtotal").notNull(),
  taxTotal: money("tax_total").notNull(),
  total: money("total").notNull(),
  status: text("status").notNull().default("PLACED"), // PLACED | PREPARING | READY | SERVED | CANCELLED
  billing: text("billing").notNull(), // ROOM_CHARGE | DIRECT
  paymentStatus: text("payment_status").notNull().default("UNPAID"), // UNPAID | PAID | POSTED_TO_ROOM
  notes: text("notes").notNull().default(""),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const orderItems = pgTable("order_items", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  menuItemId: integer("menu_item_id").notNull().references(() => menuItems.id),
  name: text("name").notNull(),
  quantity: integer("quantity").notNull(),
  unitPrice: money("unit_price").notNull(),
  amount: money("amount").notNull(),
});

/* ───────────── D8 Notification Data ───────────── */

export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    channel: text("channel").notNull(), // IN_APP | EMAIL | SMS
    deliveryStatus: text("delivery_status").notNull(), // DELIVERED | SIMULATED | FAILED
    relatedType: text("related_type"),
    relatedId: text("related_id"),
    readAt: ts("read_at"),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt)],
);

/* ───────────── D9 Inventory & Maintenance Data ───────────── */

export const suppliers = pgTable("suppliers", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  contactPerson: text("contact_person").notNull().default(""),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  createdAt: createdAt(),
});

export const inventoryItems = pgTable("inventory_items", {
  id: serial("id").primaryKey(),
  sku: text("sku").notNull().unique(),
  name: text("name").notNull(),
  category: text("category").notNull(), // HOUSEKEEPING | FOOD | TOILETRIES | LINEN | BEVERAGE | OTHER
  unit: text("unit").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 2, mode: "number" }).notNull().default(0),
  reorderLevel: numeric("reorder_level", { precision: 12, scale: 2, mode: "number" }).notNull(),
  unitCost: money("unit_cost").notNull(),
  supplierId: integer("supplier_id").references(() => suppliers.id),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const inventoryTransactions = pgTable("inventory_transactions", {
  id: serial("id").primaryKey(),
  itemId: integer("item_id").notNull().references(() => inventoryItems.id),
  txnType: text("txn_type").notNull(), // RECEIPT | ISSUE | ADJUSTMENT
  quantity: numeric("quantity", { precision: 12, scale: 2, mode: "number" }).notNull(), // signed delta
  unitCost: money("unit_cost"),
  reference: text("reference").unique(),
  reason: text("reason").notNull().default(""),
  balanceAfter: numeric("balance_after", { precision: 12, scale: 2, mode: "number" }).notNull(),
  txnDate: date("txn_date", { mode: "string" }).notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
});

export const maintenanceTickets = pgTable("maintenance_tickets", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  roomId: integer("room_id").references(() => rooms.id),
  assetName: text("asset_name").notNull().default(""),
  issueType: text("issue_type").notNull(), // ELECTRICAL | PLUMBING | HVAC | FURNITURE | APPLIANCE | IT | OTHER
  description: text("description").notNull(),
  priority: text("priority").notNull().default("NORMAL"),
  status: text("status").notNull().default("OPEN"), // OPEN | ASSIGNED | IN_PROGRESS | RESOLVED | CLOSED
  outOfService: boolean("out_of_service").notNull().default(false),
  assignedTo: uuid("assigned_to").references(() => users.id),
  reportedBy: uuid("reported_by").references(() => users.id),
  resolution: text("resolution").notNull().default(""),
  reportedAt: ts("reported_at").notNull().defaultNow(),
  resolvedAt: ts("resolved_at"),
  closedAt: ts("closed_at"),
  updatedAt: updatedAt(),
});

export const maintenanceUpdates = pgTable("maintenance_updates", {
  id: serial("id").primaryKey(),
  ticketId: integer("ticket_id").notNull().references(() => maintenanceTickets.id, { onDelete: "cascade" }),
  status: text("status").notNull(),
  note: text("note").notNull().default(""),
  actorId: uuid("actor_id").references(() => users.id),
  createdAt: createdAt(),
});

/* ───────────── D11 Feedback & Complaint Data ───────────── */

export const reviews = pgTable("reviews", {
  id: serial("id").primaryKey(),
  stayId: uuid("stay_id").notNull().unique().references(() => stays.id),
  reservationId: uuid("reservation_id").notNull().references(() => reservations.id),
  guestId: uuid("guest_id").notNull().references(() => users.id),
  rating: integer("rating").notNull(),
  roomRating: integer("room_rating").notNull(),
  serviceRating: integer("service_rating").notNull(),
  diningRating: integer("dining_rating"),
  title: text("title").notNull(),
  body: text("body").notNull(),
  status: text("status").notNull().default("PENDING"), // PENDING | APPROVED | REJECTED
  moderationNote: text("moderation_note"),
  moderatedBy: uuid("moderated_by").references(() => users.id),
  createdAt: createdAt(),
});

export const tickets = pgTable("tickets", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  requesterId: uuid("requester_id").notNull().references(() => users.id),
  reservationId: uuid("reservation_id").references(() => reservations.id),
  category: text("category").notNull(), // ROOM | SERVICE | BILLING | PAYMENT | HOUSEKEEPING | OTHER
  subject: text("subject").notNull(),
  description: text("description").notNull(),
  evidenceUrl: text("evidence_url"),
  priority: text("priority").notNull().default("NORMAL"),
  status: text("status").notNull().default("OPEN"), // OPEN | IN_PROGRESS | ESCALATED | RESOLVED | CLOSED
  escalationLevel: integer("escalation_level").notNull().default(0),
  assignedTo: uuid("assigned_to").references(() => users.id),
  resolution: text("resolution").notNull().default(""),
  closedAt: ts("closed_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const ticketUpdates = pgTable("ticket_updates", {
  id: serial("id").primaryKey(),
  ticketId: integer("ticket_id").notNull().references(() => tickets.id, { onDelete: "cascade" }),
  actorId: uuid("actor_id").references(() => users.id),
  status: text("status").notNull(),
  note: text("note").notNull(),
  createdAt: createdAt(),
});

/* ───────────── Tax & Charge Configuration ───────────── */

export const chargeRules = pgTable("charge_rules", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  // TAX | SERVICE_CHARGE | CONVENIENCE_FEE | EXTRA_PERSON | EARLY_CHECKIN | LATE_CHECKOUT
  chargeType: text("charge_type").notNull(),
  calc: text("calc").notNull(), // PERCENT | FIXED
  value: money("value").notNull(),
  appliesTo: text("applies_to").notNull(), // ROOM | FOOD | SERVICE | ALL
  minBase: money("min_base"), // optional slab: applies only when nightly rate >= minBase
  maxBase: money("max_base"), // optional slab: applies only when nightly rate <  maxBase
  validFrom: date("valid_from", { mode: "string" }).notNull(),
  validTo: date("valid_to", { mode: "string" }),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ───────────── D13 Audit Log Data ───────────── */

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    actorId: uuid("actor_id"),
    actorName: text("actor_name"),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    oldValue: jsonb("old_value"),
    newValue: jsonb("new_value"),
    source: text("source"),
    result: text("result").notNull().default("SUCCESS"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_created_idx").on(t.createdAt)],
);

/* ───────────── D14 Report & Analytics Data ───────────── */

export const reportRuns = pgTable("report_runs", {
  id: serial("id").primaryKey(),
  reportType: text("report_type").notNull(),
  params: jsonb("params").notNull(),
  summary: jsonb("summary").notNull(),
  generatedBy: uuid("generated_by").references(() => users.id),
  createdAt: createdAt(),
});

/* ───────────── System Configuration & Backup ───────────── */

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  description: text("description").notNull().default(""),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: updatedAt(),
});

export const backups = pgTable("backups", {
  id: serial("id").primaryKey(),
  scope: text("scope").notNull(), // FULL | OPERATIONAL | CONFIGURATION
  trigger: text("trigger").notNull(), // MANUAL | SCHEDULED
  status: text("status").notNull(), // RUNNING | COMPLETED | FAILED
  storageTarget: text("storage_target").notNull().default("DATABASE"),
  tableCounts: jsonb("table_counts").$type<Record<string, number>>(),
  sizeBytes: integer("size_bytes"),
  payload: jsonb("payload"),
  error: text("error"),
  retentionDays: integer("retention_days").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  completedAt: ts("completed_at"),
});
