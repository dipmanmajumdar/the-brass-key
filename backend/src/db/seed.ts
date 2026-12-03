/**
 * Seeds The Brass Key with a realistic, internally consistent data set relative to "today".
 * Idempotent: does nothing if the database is already seeded (unless run with --reset).
 */
import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./client.js";
import * as s from "./schema.js";
import { DEFAULT_ROLES } from "../lib/permissions.js";
import { SETTING_DEFAULTS } from "../lib/settings.js";
import { addDays, today } from "../lib/dates.js";
import { buildInvoice, syncInvoice } from "../lib/billing.js";
import { quote } from "../lib/pricing.js";
import { code } from "../lib/codes.js";
import { round2 } from "../lib/money.js";
import { notify } from "../lib/notify.js";

const DEMO_PASSWORD = "BrassKey@2026";
const T = today();
const day = (n: number) => addDays(T, n);
const at = (date: string, hhmm = "12:00") => new Date(`${date}T${hhmm}:00+05:30`);
const img = (id: string) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=1600&q=80`;

// Deterministic pseudo-random generator so every seed produces the same hotel.
let seedState = 20261203;
const rand = () => ((seedState = (seedState * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];

async function reset() {
  const tables = await db.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public' and tablename not like '__drizzle%'`);
  // TRUNCATE does not fire row-level triggers, so the append-only audit table can be cleared for a full reset.
  const list = tables.rows.map((t) => `"${t.tablename}"`).join(", ");
  if (list) await db.execute(sql.raw(`TRUNCATE ${list} RESTART IDENTITY CASCADE`));
  console.log("[seed] database reset");
}

async function main() {
  if (process.argv.includes("--reset")) await reset();
  const existing = await db.select().from(s.roles).limit(1);
  if (existing.length) {
    console.log("[seed] already seeded — skipping");
    return;
  }
  const started = Date.now();
  console.log(`[seed] seeding relative to ${T}…`);
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);

  /* Roles & settings */
  await db.insert(s.roles).values(DEFAULT_ROLES.map((r) => ({ ...r, permissions: [...r.permissions] })));
  await db.insert(s.settings).values(Object.entries(SETTING_DEFAULTS).map(([key, v]) => ({ key, value: v.value, description: v.description })));

  /* Staff */
  const prefsStaff = { emailNotifications: false, smsNotifications: false, marketing: false, preferredChannel: "IN_APP" as const };
  const staffDefs = [
    { name: "Aarav Sen", email: "admin@brasskey.test", mobile: "9830000001", role: "ADMIN", dept: "MANAGEMENT", title: "General Manager" },
    { name: "Meera Iyer", email: "manager@brasskey.test", mobile: "9830000002", role: "MANAGER", dept: "MANAGEMENT", title: "Operations Manager" },
    { name: "Rohan Das", email: "reception@brasskey.test", mobile: "9830000003", role: "RECEPTIONIST", dept: "FRONT_OFFICE", title: "Front Office Executive" },
    { name: "Ananya Ghosh", email: "reception2@brasskey.test", mobile: "9830000004", role: "RECEPTIONIST", dept: "FRONT_OFFICE", title: "Guest Relations Associate" },
    { name: "Sunita Roy", email: "housekeeping@brasskey.test", mobile: "9830000005", role: "HOUSEKEEPING", dept: "HOUSEKEEPING", title: "Room Attendant" },
    { name: "Bikash Mondal", email: "housekeeping2@brasskey.test", mobile: "9830000006", role: "HOUSEKEEPING", dept: "HOUSEKEEPING", title: "Room Attendant" },
    { name: "Farhan Ali", email: "restaurant@brasskey.test", mobile: "9830000007", role: "RESTAURANT", dept: "FOOD_BEVERAGE", title: "Restaurant Captain" },
    { name: "Prakash Nair", email: "maintenance@brasskey.test", mobile: "9830000008", role: "MAINTENANCE", dept: "MAINTENANCE", title: "Maintenance Technician" },
  ];
  const staffUsers: Record<string, typeof s.users.$inferSelect> = {};
  const staffRows: Record<string, typeof s.staff.$inferSelect> = {};
  for (const [i, d] of staffDefs.entries()) {
    const [u] = await db
      .insert(s.users)
      .values({ fullName: d.name, email: d.email, mobile: d.mobile, passwordHash: hash, roleKey: d.role, city: "Kolkata", verificationStatus: "VERIFIED", preferences: prefsStaff, createdAt: at(day(-400)) })
      .returning();
    const [st] = await db
      .insert(s.staff)
      .values({ userId: u.id, employeeCode: `BK-E${101 + i}`, department: d.dept, designation: d.title, joinedOn: day(-400 + i * 20) })
      .returning();
    staffUsers[d.email.split("@")[0]] = u;
    staffRows[d.email.split("@")[0]] = st;
  }
  const admin = staffUsers.admin;
  const reception = staffUsers.reception;

  /* Shifts: yesterday → +6 days */
  const shiftPlan: Record<string, "MORNING" | "EVENING" | "NIGHT"> = {
    admin: "MORNING", manager: "MORNING", reception: "MORNING", reception2: "EVENING", housekeeping: "MORNING", housekeeping2: "MORNING", restaurant: "EVENING", maintenance: "MORNING",
  };
  const times = { MORNING: ["06:00", "14:00"], EVENING: ["14:00", "22:00"], NIGHT: ["22:00", "06:00"] } as const;
  for (let offset = -1; offset <= 6; offset++) {
    for (const [key, shift] of Object.entries(shiftPlan)) {
      const type = key === "reception2" && offset % 3 === 0 ? "NIGHT" : shift;
      const attendance = offset < 0 ? "PRESENT" : offset === 0 ? (key === "reception2" || key === "restaurant" ? "SCHEDULED" : "PRESENT") : key === "housekeeping2" && offset === 1 ? "LEAVE" : "SCHEDULED";
      await db.insert(s.shifts).values({ staffId: staffRows[key].id, dutyDate: day(offset), shiftType: type, startTime: times[type][0], endTime: times[type][1], attendance });
    }
  }

  /* Guests */
  const guestDefs = [
    { name: "Priya Sharma", email: "guest@brasskey.test", mobile: "9876500001", city: "Mumbai", country: "India", idType: "AADHAAR", idNumber: "482937561024" },
    { name: "Arjun Mehta", email: "arjun.mehta@brasskey.test", mobile: "9876500002", city: "New Delhi", country: "India", idType: "PAN", idNumber: "ABCPM1234K" },
    { name: "Kavya Reddy", email: "kavya.reddy@brasskey.test", mobile: "9876500003", city: "Hyderabad", country: "India", idType: "AADHAAR", idNumber: "729384650192" },
    { name: "Siddharth Bose", email: "siddharth.bose@brasskey.test", mobile: "9876500004", city: "Kolkata", country: "India", idType: "DRIVING_LICENCE", idNumber: "WB0120190012345" },
    { name: "Emily Carter", email: "emily.carter@brasskey.test", mobile: "447700900123", city: "London", country: "United Kingdom", idType: "PASSPORT", idNumber: "K4821937" },
    { name: "Rahul Verma", email: "rahul.verma@brasskey.test", mobile: "9876500006", city: "Pune", country: "India", idType: "AADHAAR", idNumber: "561029384756" },
    { name: "Nandini Chatterjee", email: "nandini.c@brasskey.test", mobile: "9876500007", city: "Kolkata", country: "India", idType: "VOTER_ID", idNumber: "WBX1234567" },
    { name: "Vikram Singh", email: "vikram.singh@brasskey.test", mobile: "9876500008", city: "Jaipur", country: "India", idType: "AADHAAR", idNumber: "903847561203" },
    { name: "Ishita Banerjee", email: "ishita.b@brasskey.test", mobile: "9876500009", city: "Bengaluru", country: "India", idType: "PAN", idNumber: "BQRPB5678L" },
    { name: "Daniel Okafor", email: "daniel.okafor@brasskey.test", mobile: "2348012345678", city: "Lagos", country: "Nigeria", idType: "PASSPORT", idNumber: "A0938271" },
  ];
  const guests: (typeof s.users.$inferSelect)[] = [];
  for (const [i, g] of guestDefs.entries()) {
    const [u] = await db
      .insert(s.users)
      .values({
        fullName: g.name,
        email: g.email,
        mobile: g.mobile,
        passwordHash: hash,
        roleKey: "GUEST",
        address: `${12 + i * 7} ${pick(["Lake Road", "MG Road", "Park Avenue", "Residency Road", "Linking Road"])}`,
        city: g.city,
        country: g.country,
        idType: g.idType,
        idNumber: g.idNumber,
        verificationStatus: i === 9 ? "PENDING" : "VERIFIED",
        preferences: { emailNotifications: true, smsNotifications: i % 3 === 0, marketing: i % 2 === 0, preferredChannel: "IN_APP", pillowType: i === 0 ? "Soft feather" : undefined },
        createdAt: at(day(-200 + i * 9)),
      })
      .returning();
    guests.push(u);
  }
  const [priya, arjun, kavya, siddharth, emily, rahul, nandini, vikram, ishita, daniel] = guests;

  /* Room types, rates, rooms */
  const typeDefs = [
    {
      code: "CQ", name: "Classic Queen", tagline: "Quiet comfort above Park Street", baseRate: 5500, capacity: 2, bedType: "Queen bed", sizeSqm: 26, view: "City",
      description: "A calm, well-proportioned room with a plush queen bed, writing desk and rain shower. Ideal for solo travellers and couples on a short city stay.",
      amenities: ["Free Wi-Fi", "Air conditioning", "Rain shower", "Smart TV", "Tea & coffee station", "Work desk", "In-room safe"],
      images: [img("1618773928121-c32242e63f39"), img("1522771739844-6a9f6d5f14af"), img("1584622650111-993a426fbf0a")],
    },
    {
      code: "GT", name: "Garden Twin", tagline: "Two beds, one leafy courtyard", baseRate: 6200, capacity: 3, bedType: "Two single beds", sizeSqm: 30, view: "Courtyard garden",
      description: "Twin beds overlooking the inner courtyard garden. A favourite with friends and families, with space for an extra bed on request.",
      amenities: ["Free Wi-Fi", "Air conditioning", "Garden view", "Smart TV", "Mini fridge", "Tea & coffee station", "Extra bed on request"],
      images: [img("1595576508898-0ad5c879a061"), img("1576675784201-0e142b423952"), img("1552321554-5fefe8c9ef14")],
    },
    {
      code: "DK", name: "Deluxe King", tagline: "Generous space, considered details", baseRate: 7800, capacity: 3, bedType: "King bed", sizeSqm: 36, view: "Maidan skyline",
      description: "Our most-booked room: a king bed dressed in Egyptian cotton, a reading lounge by the window and a marble bathroom with soaking tub.",
      amenities: ["Free Wi-Fi", "Air conditioning", "Soaking tub", "Smart TV", "Nespresso machine", "Minibar", "Bathrobes", "Work desk"],
      images: [img("1590490360182-c33d57733427"), img("1505693416388-ac5ce068fe85"), img("1631049307264-da0ec9d70304")],
    },
    {
      code: "HS", name: "Heritage Suite", tagline: "Teak, brass and old-Calcutta charm", baseRate: 14500, capacity: 3, bedType: "King bed", sizeSqm: 58, view: "Park Street",
      description: "A separate drawing room panelled in Burma teak, restored brass fittings and a four-poster king bed. Includes evening turn-down and butler service.",
      amenities: ["Free Wi-Fi", "Air conditioning", "Separate living room", "Butler service", "Soaking tub", "Minibar", "Nespresso machine", "Turn-down service", "Bathrobes"],
      images: [img("1590381105924-c72589b9ef3f"), img("1611892440504-42a792e24d32"), img("1540518614846-7eded433c457")],
    },
    {
      code: "BP", name: "Brass Penthouse", tagline: "The top floor, entirely yours", baseRate: 32000, capacity: 4, bedType: "King bed + sofa bed", sizeSqm: 110, view: "Panoramic city",
      description: "Floor-to-ceiling glass, a private terrace and a dining table for six. The penthouse comes with airport transfers, butler service and a private check-in.",
      amenities: ["Free Wi-Fi", "Air conditioning", "Private terrace", "Butler service", "Airport transfer", "Dining area", "Soaking tub", "Minibar", "Nespresso machine", "Turn-down service"],
      images: [img("1578683010236-d716f9a3f461"), img("1616594039964-ae9021a400a0"), img("1600210492486-724fe5c67fb0")],
    },
  ];
  const types: Record<string, typeof s.roomTypes.$inferSelect> = {};
  for (const t of typeDefs) {
    const [row] = await db.insert(s.roomTypes).values(t).returning();
    types[t.code] = row;
  }
  const festiveStart = `${T.slice(0, 4)}-12-20`;
  const festiveEnd = `${Number(T.slice(0, 4)) + 1}-01-05`;
  const seasonMult: Record<string, number> = { CQ: 6900, GT: 7600, DK: 9800, HS: 17500, BP: 38000 };
  for (const [codeKey, rate] of Object.entries(seasonMult)) {
    await db.insert(s.seasonalRates).values({ roomTypeId: types[codeKey].id, name: "Winter festive season", startDate: festiveStart, endDate: festiveEnd, rate });
  }

  const roomPlan: [string, string[], number][] = [
    ["CQ", ["101", "102", "103", "104", "105", "106", "107", "108"], 1],
    ["GT", ["201", "202", "203", "204", "205", "206"], 2],
    ["DK", ["301", "302", "303", "304", "305", "306", "307", "308"], 3],
    ["HS", ["401", "402", "403", "404"], 4],
    ["BP", ["501", "502"], 5],
  ];
  const rooms: Record<string, typeof s.rooms.$inferSelect> = {};
  for (const [typeCode, numbers, floor] of roomPlan) {
    for (const number of numbers) {
      const [row] = await db.insert(s.rooms).values({ number, floor, roomTypeId: types[typeCode].id }).returning();
      rooms[number] = row;
    }
  }

  /* Taxes & charges — Indian GST slabs for accommodation and F&B */
  const ruleStart = `${Number(T.slice(0, 4)) - 1}-04-01`;
  await db.insert(s.chargeRules).values([
    { code: "GST-ROOM-5", name: "GST on room (tariff ≤ ₹7,500)", chargeType: "TAX", calc: "PERCENT", value: 5, appliesTo: "ROOM", maxBase: 7500.01, validFrom: ruleStart },
    { code: "GST-ROOM-18", name: "GST on room (tariff > ₹7,500)", chargeType: "TAX", calc: "PERCENT", value: 18, appliesTo: "ROOM", minBase: 7500.01, validFrom: ruleStart },
    { code: "GST-FNB", name: "GST on food & beverage", chargeType: "TAX", calc: "PERCENT", value: 5, appliesTo: "FOOD", validFrom: ruleStart },
    { code: "GST-SVC", name: "GST on services", chargeType: "TAX", calc: "PERCENT", value: 18, appliesTo: "SERVICE", validFrom: ruleStart },
    { code: "XTRA-ADULT", name: "Extra adult (per night)", chargeType: "EXTRA_PERSON", calc: "FIXED", value: 1500, appliesTo: "ROOM", validFrom: ruleStart },
    { code: "LATE-CO", name: "Late check-out fee", chargeType: "LATE_CHECKOUT", calc: "FIXED", value: 2000, appliesTo: "SERVICE", validFrom: ruleStart },
    { code: "EARLY-CI", name: "Early check-in fee", chargeType: "EARLY_CHECKIN", calc: "FIXED", value: 1500, appliesTo: "SERVICE", validFrom: ruleStart, active: false },
  ]);

  /* Offers */
  const year = Number(T.slice(0, 4));
  const [winter] = await db
    .insert(s.offers)
    .values([
      { code: "WINTER15", name: "Winter in Calcutta", description: "15% off stays of two nights or more this winter, with mulled wine in the Brass Bar.", offerType: "SEASONAL", discountType: "PERCENT", discountValue: 15, validFrom: `${year}-11-15`, validTo: `${year + 1}-02-28`, minNights: 2, inclusions: "Welcome mulled wine • Late check-out on request", image: img("1533777857889-4be7c70b33f7") },
      { code: "STAY3", name: "Stay Longer", description: "Book three nights or more and save 20% on the room rate.", offerType: "PROMO", discountType: "PERCENT", discountValue: 20, validFrom: day(-30), validTo: day(120), minNights: 3, usageLimit: 200, inclusions: "Daily breakfast for two", image: img("1600210492486-724fe5c67fb0") },
      { code: "BREAKFAST", name: "Bed & Breakfast", description: "A ₹1,200 credit per stay towards breakfast at Brass & Bloom.", offerType: "MEAL_PACKAGE", discountType: "FIXED", discountValue: 1200, validFrom: day(-60), validTo: day(180), minNights: 1, inclusions: "Breakfast for two at Brass & Bloom", image: img("1414235077428-338989a2e8c0") },
      { code: "CORP10", name: "Corporate Rate", description: "10% off for business travellers on Deluxe King rooms.", offerType: "CORPORATE", discountType: "PERCENT", discountValue: 10, validFrom: day(-90), validTo: day(270), minNights: 1, eligibleRoomTypeIds: [types.DK.id], inclusions: "Lounge access • Pressing of one garment", image: img("1621293954908-907159247fc8") },
    ])
    .returning();

  /* Menu */
  const menu = [
    ["Kolkata Masala Omelette", "BREAKFAST", 320, false, "Three eggs, green chilli, onion, buttered toast"],
    ["Luchi & Cholar Dal", "BREAKFAST", 360, true, "Puffed flour bread with Bengal gram, coconut and raisins"],
    ["Avocado Sourdough", "BREAKFAST", 480, true, "Smashed avocado, feta, chilli flakes"],
    ["Fish Fry, Calcutta-style", "STARTERS", 540, false, "Bhetki in panko, kasundi mustard"],
    ["Mochar Chop", "STARTERS", 380, true, "Banana-blossom croquettes, tamarind chutney"],
    ["Chicken Tikka", "STARTERS", 560, false, "Charcoal-grilled, mint chutney"],
    ["Kosha Mangsho", "MAINS", 890, false, "Slow-cooked mutton curry, steamed rice"],
    ["Daab Chingri", "MAINS", 1150, false, "Prawns cooked in tender coconut"],
    ["Paneer Butter Masala", "MAINS", 640, true, "Cottage cheese, tomato butter gravy, naan"],
    ["Grilled Chicken & Greens", "MAINS", 780, false, "Herb jus, sautéed seasonal vegetables"],
    ["Wild Mushroom Risotto", "MAINS", 720, true, "Arborio, parmesan, truffle oil"],
    ["Mishti Doi Panna Cotta", "DESSERTS", 340, true, "Bengali sweet yoghurt, jaggery tuile"],
    ["Nolen Gur Crème Brûlée", "DESSERTS", 380, true, "Date-palm jaggery custard"],
    ["Dark Chocolate Fondant", "DESSERTS", 420, true, "Vanilla bean ice cream"],
    ["Darjeeling First Flush", "BEVERAGES", 220, true, "Single-estate tea, pot for one"],
    ["Fresh Lime Soda", "BEVERAGES", 180, true, "Sweet or salted"],
    ["Cold Brew Coffee", "BEVERAGES", 260, true, "Slow-steeped 18 hours"],
    ["Brass Key Old Fashioned (mocktail)", "BEVERAGES", 320, true, "Smoked jaggery, orange bitters, soda"],
  ] as const;
  const menuRows = await db
    .insert(s.menuItems)
    .values(menu.map(([name, category, price, vegetarian, description]) => ({ name, category, price, vegetarian, description })))
    .returning();
  const menuBy = (name: string) => menuRows.find((m) => m.name === name)!;

  /* Suppliers & inventory */
  const sup = await db
    .insert(s.suppliers)
    .values([
      { name: "Eastern Linen Co.", contactPerson: "Subhash Paul", phone: "9831011111", email: "orders@easternlinen.test" },
      { name: "Hooghly Fresh Produce", contactPerson: "Mitali Saha", phone: "9831022222", email: "sales@hooghlyfresh.test" },
      { name: "Bengal Hygiene Supplies", contactPerson: "Asif Khan", phone: "9831033333", email: "hello@bengalhygiene.test" },
      { name: "Darjeeling Leaf Traders", contactPerson: "Pema Lepcha", phone: "9831044444", email: "trade@darjeelingleaf.test" },
    ])
    .returning();
  const inv = [
    ["LIN-BSHEET-K", "King bed sheet (white)", "LINEN", "pcs", 140, 60, 850, 0],
    ["LIN-TOWEL-B", "Bath towel", "LINEN", "pcs", 210, 80, 420, 0],
    ["LIN-ROBE", "Bathrobe", "LINEN", "pcs", 38, 30, 1650, 0],
    ["TOI-SHAMP-30", "Shampoo 30ml", "TOILETRIES", "bottles", 420, 200, 38, 2],
    ["TOI-SOAP-40", "Sandalwood soap 40g", "TOILETRIES", "bars", 160, 200, 32, 2],
    ["TOI-DKIT", "Dental kit", "TOILETRIES", "kits", 300, 150, 24, 2],
    ["HK-DETERG-5L", "Floor cleaner 5L", "HOUSEKEEPING", "cans", 18, 10, 640, 2],
    ["HK-GARB-BAG", "Garbage bags (roll)", "HOUSEKEEPING", "rolls", 9, 15, 110, 2],
    ["FOOD-RICE-GB", "Gobindobhog rice", "FOOD", "kg", 85, 40, 140, 1],
    ["FOOD-MUTTON", "Mutton (fresh)", "FOOD", "kg", 14, 10, 820, 1],
    ["FOOD-PRAWN", "Tiger prawns", "FOOD", "kg", 6, 8, 1150, 1],
    ["FOOD-JAGGERY", "Nolen gur (date-palm jaggery)", "FOOD", "kg", 12, 5, 380, 1],
    ["BEV-TEA-FF", "Darjeeling first flush", "BEVERAGE", "kg", 4, 2, 4200, 3],
    ["BEV-COFFEE", "Coffee beans", "BEVERAGE", "kg", 9, 5, 1800, 3],
    ["BEV-WATER", "Mineral water 1L", "BEVERAGE", "bottles", 480, 300, 22, 1],
  ] as const;
  for (const [sku, name, category, unit, qty, reorder, cost, supIdx] of inv) {
    const [item] = await db.insert(s.inventoryItems).values({ sku, name, category, unit, quantity: qty, reorderLevel: reorder, unitCost: cost, supplierId: sup[supIdx].id }).returning();
    await db.insert(s.inventoryTransactions).values({ itemId: item.id, txnType: "RECEIPT", quantity: qty + 20, unitCost: cost, reference: `GRN-${sku}`, reason: "Opening stock", balanceAfter: qty + 20, txnDate: day(-14), createdBy: staffUsers.manager.id, createdAt: at(day(-14), "10:00") });
    await db.insert(s.inventoryTransactions).values({ itemId: item.id, txnType: "ISSUE", quantity: -20, reason: "Issued to floor", balanceAfter: qty, txnDate: day(-2), createdBy: staffUsers.housekeeping.id, createdAt: at(day(-2), "09:30") });
  }

  /* ───────────── Reservations ───────────── */
  const occupancy = new Map<number, [string, string][]>();
  const permanentlyUnavailable = new Set([rooms["108"].id]); // out of service
  const blockedRanges = new Map<number, [string, string]>([[rooms["206"].id, [T, day(2)]]]);
  const isFree = (roomId: number, inD: string, outD: string) =>
    !permanentlyUnavailable.has(roomId) &&
    !(blockedRanges.get(roomId) && blockedRanges.get(roomId)![0] < outD && blockedRanges.get(roomId)![1] > inD) &&
    !(occupancy.get(roomId) ?? []).some(([a, b]) => a < outD && b > inD);
  const take = (roomId: number, inD: string, outD: string) => occupancy.set(roomId, [...(occupancy.get(roomId) ?? []), [inD, outD]]);
  const freeRoom = (typeCode: string, inD: string, outD: string) =>
    Object.values(rooms).find((r) => r.roomTypeId === types[typeCode].id && isFree(r.id, inD, outD));

  type ResOpts = {
    guest: typeof priya; type: string; inD: string; outD: string; adults?: number; children?: number; room?: string | null; assign?: boolean;
    status: "CONFIRMED" | "CHECKED_IN" | "CHECKED_OUT" | "CANCELLED" | "NO_SHOW"; ratePlan?: "FLEXIBLE" | "NON_REFUNDABLE"; offer?: string; depositPaid?: boolean;
    source?: string; requests?: string; createdDaysBefore?: number; method?: "CARD" | "UPI" | "CASH";
  };
  const created: Record<string, typeof s.reservations.$inferSelect> = {};

  async function makeReservation(o: ResOpts, label?: string) {
    const q = await quote({ roomTypeId: types[o.type].id, checkIn: o.inD, checkOut: o.outD, adults: o.adults ?? 2, children: o.children ?? 0, ratePlan: o.ratePlan ?? "FLEXIBLE", offerCode: o.offer ?? null });
    let room = o.room ? rooms[o.room] : null;
    const holdsInventory = ["CONFIRMED", "CHECKED_IN", "CHECKED_OUT"].includes(o.status);
    if (holdsInventory) {
      if (room && !isFree(room.id, o.inD, o.outD)) throw new Error(`Seed clash on room ${room.number}`);
      const r = room ?? freeRoom(o.type, o.inD, o.outD);
      if (!r) return null;
      take(r.id, o.inD, o.outD);
      room = o.assign === false ? null : r;
    }
    const createdAt = at(addDays(o.inD, -(o.createdDaysBefore ?? 12)), "15:20");
    const method = o.method ?? pick(["CARD", "UPI", "CARD"] as const);
    const instrument = method === "CARD" ? `${pick(["Visa", "Mastercard", "RuPay"])} •• ${String(1000 + Math.floor(rand() * 8999))}` : method === "UPI" ? `UPI • ${o.guest.fullName.split(" ")[0].toLowerCase()}@okaxis` : "Cash at desk";
    return db.transaction(async (tx) => {
      const [res] = await tx
        .insert(s.reservations)
        .values({
          code: code("BK", 6), guestId: o.guest.id, roomTypeId: types[o.type].id, roomId: o.status === "CANCELLED" || o.status === "NO_SHOW" ? null : room?.id ?? null,
          checkIn: o.inD, checkOut: o.outD, nights: q.nights, adults: o.adults ?? 2, children: o.children ?? 0, ratePlan: o.ratePlan ?? "FLEXIBLE", offerId: q.offer?.id ?? null,
          specialRequests: o.requests ?? "", nightly: q.nightly, roomTotal: q.roomTotal, extraPersonTotal: q.extraPersonTotal, discountTotal: q.discountTotal, taxTotal: q.taxTotal,
          grandTotal: q.grandTotal, depositRequired: q.depositRequired, depositPaid: o.depositPaid ? q.depositRequired : 0, depositPreference: o.depositPaid ? "PAY_NOW" : "PAY_AT_HOTEL",
          status: o.status, source: o.source ?? pick(["ONLINE", "ONLINE", "FRONT_DESK"]), createdBy: o.guest.id, createdAt, updatedAt: createdAt,
          ...(o.status === "CANCELLED" ? { cancellationReason: "Change of travel plans", cancelledAt: at(addDays(o.inD, -5)) } : {}),
        })
        .returning();
      if (q.offer) await tx.update(s.offers).set({ usedCount: sql`${s.offers.usedCount} + 1` }).where(eq(s.offers.id, q.offer.id));
      await tx.insert(s.reservationHistory).values({ reservationId: res.id, action: "CREATED", next: { checkIn: res.checkIn, checkOut: res.checkOut, grandTotal: res.grandTotal }, actorId: o.guest.id, createdAt });
      let deposit: typeof s.payments.$inferSelect | null = null;
      if (o.depositPaid) {
        [deposit] = await tx
          .insert(s.payments)
          .values({ reference: code("PAY", 8), reservationId: res.id, guestId: o.guest.id, purpose: "DEPOSIT", amount: q.depositRequired, method, instrument, status: "SUCCESS", gatewayRef: `ch_${code("X", 12).slice(2).toLowerCase()}`, createdBy: o.guest.id, createdAt })
          .returning();
      }
      if (o.status === "CANCELLED" && deposit && !label) {
        // Background cancellations were refunded in full.
        await tx.insert(s.refunds).values({ reference: code("RF", 8), paymentId: deposit.id, reservationId: res.id, amount: deposit.amount, refundType: "CANCELLATION", reason: "Change of travel plans", status: "PROCESSED", gatewayRef: `re_${code("X", 10).slice(2).toLowerCase()}`, requestedBy: o.guest.id, decidedBy: staffUsers.manager.id, processedAt: at(addDays(o.inD, -4)), createdAt: at(addDays(o.inD, -5)) });
        await tx.update(s.payments).set({ refundedAmount: deposit.amount }).where(eq(s.payments.id, deposit.id));
      }
      if (o.status === "CHECKED_IN" || o.status === "CHECKED_OUT") {
        const checkInAt = at(o.inD, pick(["13:10", "14:05", "15:40", "16:25", "18:05"]));
        const [stay] = await tx
          .insert(s.stays)
          .values({
            reservationId: res.id, guestId: o.guest.id, roomId: room!.id, checkInAt, expectedCheckOut: o.outD, adults: res.adults, children: res.children,
            idVerified: `${(o.guest.idType ?? "ID").replace(/_/g, " ")} •• ${(o.guest.idNumber ?? "0000").slice(-4)}`, checkedInBy: pick([reception.id, staffUsers.reception2.id]),
            status: o.status === "CHECKED_OUT" ? "COMPLETED" : "ACTIVE", checkOutAt: o.status === "CHECKED_OUT" ? at(o.outD, pick(["09:40", "10:15", "10:50", "11:05"])) : null,
            checkedOutBy: o.status === "CHECKED_OUT" ? pick([reception.id, staffUsers.reception2.id]) : null, createdAt: checkInAt,
          })
          .returning();
        await tx.insert(s.reservationHistory).values({ reservationId: res.id, action: "CHECKED_IN", next: { roomId: room!.id }, actorId: reception.id, createdAt: checkInAt });
        if (o.status === "CHECKED_IN" && !o.depositPaid) {
          // Deposit collected at the desk on arrival.
          await tx.insert(s.payments).values({ reference: code("PAY", 8), reservationId: res.id, guestId: o.guest.id, purpose: "DEPOSIT", amount: q.depositRequired, method: "CASH", instrument: "Cash at desk", status: "SUCCESS", gatewayRef: `cash_${code("X", 10).slice(2).toLowerCase()}`, createdBy: reception.id, createdAt: checkInAt });
          await tx.update(s.reservations).set({ depositPaid: q.depositRequired }).where(eq(s.reservations.id, res.id));
        }
        if (o.status === "CHECKED_OUT") {
          if (rand() < 0.5) {
            const dish = pick(menuRows);
            const qty = 1 + Math.floor(rand() * 2);
            await tx.insert(s.folioCharges).values({ stayId: stay.id, category: "FOOD", description: `In-room dining — ${dish.name}`, quantity: qty, unitPrice: dish.price, amount: round2(dish.price * qty), sourceType: "MANUAL", sourceId: code("SEED", 8), postedBy: staffUsers.restaurant.id, createdAt: checkInAt });
          }
          const invoice = await buildInvoice(tx, stay.id, { issue: true });
          const checkoutAt = at(o.outD, "10:30");
          const balance = round2(invoice!.total - (deposit?.amount ?? 0));
          if (balance > 0) {
            await tx.insert(s.payments).values({ reference: code("PAY", 8), reservationId: res.id, invoiceId: invoice!.id, guestId: o.guest.id, purpose: "INVOICE", amount: balance, method, instrument, status: "SUCCESS", gatewayRef: `ch_${code("X", 12).slice(2).toLowerCase()}`, createdBy: reception.id, createdAt: checkoutAt });
          }
          await syncInvoice(res.id, tx);
          await tx.update(s.invoices).set({ issuedAt: checkoutAt, createdAt: checkoutAt, updatedAt: checkoutAt }).where(eq(s.invoices.id, invoice!.id));
          await tx.insert(s.reservationHistory).values({ reservationId: res.id, action: "CHECKED_OUT", next: { invoice: invoice!.number }, actorId: reception.id, createdAt: checkoutAt });
        }
      }
      if (label) created[label] = res;
      return res;
    });
  }

  // Named scenarios used in the demo.
  await makeReservation({ guest: priya, type: "DK", inD: day(-40), outD: day(-37), room: "302", status: "CHECKED_OUT", depositPaid: true }, "priyaPast");
  await makeReservation({ guest: arjun, type: "HS", inD: day(-30), outD: day(-27), room: "401", status: "CHECKED_OUT", depositPaid: true }, "arjunPast");
  await makeReservation({ guest: emily, type: "CQ", inD: day(-25), outD: day(-22), room: "102", status: "CHECKED_OUT", depositPaid: true, adults: 1 }, "emilyPast");
  await makeReservation({ guest: kavya, type: "GT", inD: day(-20), outD: day(-18), room: "202", status: "CHECKED_OUT", depositPaid: true, adults: 2, children: 1 }, "kavyaPast");
  await makeReservation({ guest: siddharth, type: "BP", inD: day(-15), outD: day(-13), room: "501", status: "CHECKED_OUT", depositPaid: true, adults: 3 }, "sidPast");
  await makeReservation({ guest: rahul, type: "DK", inD: day(-12), outD: day(-10), room: "304", status: "CHECKED_OUT", depositPaid: true }, "rahulPast");
  await makeReservation({ guest: nandini, type: "CQ", inD: day(-9), outD: day(-7), room: "103", status: "CHECKED_OUT", depositPaid: true }, "nandiniPast");
  await makeReservation({ guest: daniel, type: "DK", inD: day(-6), outD: day(-4), room: "306", status: "CHECKED_OUT", depositPaid: true, adults: 1 }, "danielPast");
  await makeReservation({ guest: vikram, type: "CQ", inD: day(-5), outD: day(-3), room: "105", status: "CHECKED_OUT", depositPaid: true }, "vikramPast");

  // In-house guests.
  await makeReservation({ guest: priya, type: "CQ", inD: day(-1), outD: day(2), room: "104", status: "CHECKED_IN", depositPaid: true, requests: "Feather pillows, quiet room", method: "CARD" }, "priyaNow");
  await makeReservation({ guest: ishita, type: "DK", inD: day(-2), outD: T, room: "305", status: "CHECKED_IN", depositPaid: false }, "ishitaNow");
  await makeReservation({ guest: kavya, type: "HS", inD: day(-1), outD: day(3), room: "402", status: "CHECKED_IN", depositPaid: true, adults: 2, children: 1 }, "kavyaNow");
  await makeReservation({ guest: emily, type: "GT", inD: T, outD: day(2), room: "203", status: "CHECKED_IN", depositPaid: true, adults: 2 }, "emilyNow");

  // Today's arrivals.
  await makeReservation({ guest: rahul, type: "DK", inD: T, outD: day(3), room: "303", status: "CONFIRMED", depositPaid: true, requests: "Airport pickup at 2 pm" }, "rahulArr");
  await makeReservation({ guest: vikram, type: "CQ", inD: T, outD: day(1), status: "CONFIRMED", depositPaid: false, assign: false }, "vikramArr");
  await makeReservation({ guest: daniel, type: "BP", inD: T, outD: day(2), status: "CONFIRMED", depositPaid: true, assign: false, adults: 2 }, "danielArr");

  // Future bookings.
  await makeReservation({ guest: priya, type: "HS", inD: day(20), outD: day(23), status: "CONFIRMED", depositPaid: true, offer: "WINTER15", assign: false, requests: "Anniversary — flowers in the room please" }, "priyaFuture");
  await makeReservation({ guest: siddharth, type: "GT", inD: day(5), outD: day(7), status: "CONFIRMED", depositPaid: false, assign: false, adults: 3 }, "sidFuture");
  await makeReservation({ guest: nandini, type: "DK", inD: day(10), outD: day(12), status: "CONFIRMED", ratePlan: "NON_REFUNDABLE", depositPaid: true, assign: false }, "nandiniFuture");
  await makeReservation({ guest: arjun, type: "DK", inD: day(8), outD: day(10), status: "CANCELLED", depositPaid: true, assign: false }, "arjunCancelled");

  // Background history and forward demand for analytics.
  const typeCodes = ["CQ", "CQ", "GT", "DK", "DK", "DK", "HS", "BP"];
  for (let i = 0; i < 46; i++) {
    const nights = 1 + Math.floor(rand() * 4);
    const inD = day(-58 + Math.floor(rand() * 54));
    const outD = addDays(inD, nights);
    if (outD > day(-1)) continue;
    const r = rand();
    const status = r < 0.8 ? "CHECKED_OUT" : r < 0.94 ? "CANCELLED" : "NO_SHOW";
    await makeReservation({ guest: pick(guests), type: pick(typeCodes), inD, outD, status, depositPaid: status !== "NO_SHOW", createdDaysBefore: 3 + Math.floor(rand() * 30) });
  }
  for (let i = 0; i < 22; i++) {
    const nights = 1 + Math.floor(rand() * 4);
    const inD = day(1 + Math.floor(rand() * 40));
    await makeReservation({ guest: pick(guests), type: pick(typeCodes), inD, outD: addDays(inD, nights), status: "CONFIRMED", depositPaid: rand() < 0.6, assign: false, createdDaysBefore: 2 + Math.floor(rand() * 20) });
  }
  // Clean up the cancelled booking: retained fee 0 → refund pending approval.
  const cancelled = created.arjunCancelled;
  const [cancelPay] = await db.select().from(s.payments).where(eq(s.payments.reservationId, cancelled.id));
  await db.insert(s.refunds).values({ reference: code("RF", 8), paymentId: cancelPay.id, reservationId: cancelled.id, amount: cancelPay.amount, refundType: "CANCELLATION", reason: "Change of travel plans", requestedBy: arjun.id, createdAt: at(day(-1), "18:00") });
  await db.insert(s.reservationHistory).values({ reservationId: cancelled.id, action: "CANCELLED", reason: "Change of travel plans", actorId: arjun.id, createdAt: at(day(-1), "18:00") });

  /* Room statuses consistent with the scenario */
  const setStatus = async (number: string, status: string, reason: string) => {
    await db.update(s.rooms).set({ status }).where(eq(s.rooms.id, rooms[number].id));
    await db.insert(s.roomStatusHistory).values({ roomId: rooms[number].id, fromStatus: "VACANT", toStatus: status, reason, changedBy: reception.id });
  };
  for (const n of ["104", "305", "402", "203"]) await setStatus(n, "OCCUPIED", "Guest checked in");
  await setStatus("303", "RESERVED", `Assigned to ${created.rahulArr.code}`);
  await setStatus("106", "CLEANING", "Departure clean");
  await setStatus("204", "CLEANING", "Departure clean");
  await setStatus("307", "INSPECTED", "Inspection passed");
  await setStatus("108", "OUT_OF_SERVICE", "AC not cooling — maintenance");
  await setStatus("206", "BLOCKED", "VIP hold");
  await db.insert(s.roomBlocks).values({ roomId: rooms["206"].id, blockType: "VIP", startDate: T, endDate: day(2), reason: "Held for visiting consul's delegation", createdBy: staffUsers.manager.id });

  /* Housekeeping */
  const hk = staffUsers.housekeeping.id;
  const hk2 = staffUsers.housekeeping2.id;
  await db.insert(s.housekeepingTasks).values([
    { roomId: rooms["106"].id, taskType: "CLEANING", priority: "HIGH", assignedTo: hk, status: "PENDING", dueAt: at(T, "13:00"), notes: "Departure clean", createdBy: reception.id },
    { roomId: rooms["204"].id, taskType: "CLEANING", priority: "HIGH", assignedTo: hk2, status: "IN_PROGRESS", startedAt: new Date(Date.now() - 25 * 60_000), dueAt: at(T, "12:30"), notes: "Departure clean", createdBy: reception.id },
    { roomId: rooms["104"].id, taskType: "TURN_DOWN", priority: "NORMAL", assignedTo: hk, status: "PENDING", dueAt: at(T, "19:30"), notes: "Guest prefers feather pillows", createdBy: staffUsers.manager.id },
    { roomId: rooms["303"].id, taskType: "SPECIAL_PREPARATION", priority: "NORMAL", assignedTo: hk, status: "DONE", startedAt: new Date(Date.now() - 90 * 60_000), completedAt: new Date(Date.now() - 60 * 60_000), notes: "Welcome amenities for arrival", createdBy: reception.id },
    { roomId: rooms["307"].id, taskType: "CLEANING", priority: "NORMAL", assignedTo: hk2, status: "INSPECTED", inspectionResult: "PASS", inspectedBy: staffUsers.manager.id, startedAt: at(T, "08:10"), completedAt: at(T, "08:55"), notes: "Departure clean", createdBy: reception.id },
  ]);
  for (let i = 0; i < 18; i++) {
    const d = day(-1 - Math.floor(rand() * 20));
    const start = at(d, `${String(8 + Math.floor(rand() * 6)).padStart(2, "0")}:${String(Math.floor(rand() * 50)).padStart(2, "0")}`);
    await db.insert(s.housekeepingTasks).values({
      roomId: pick(Object.values(rooms)).id, taskType: pick(["CLEANING", "CLEANING", "LINEN_CHANGE", "TURN_DOWN", "DEEP_CLEAN"]), priority: "NORMAL", assignedTo: pick([hk, hk2]), status: "INSPECTED",
      inspectionResult: rand() < 0.9 ? "PASS" : "FAIL", inspectedBy: staffUsers.manager.id, startedAt: start, completedAt: new Date(start.getTime() + (25 + Math.floor(rand() * 40)) * 60_000), createdBy: reception.id, createdAt: start, updatedAt: start,
    });
  }

  /* In-house folio, orders, service requests */
  const [priyaStay] = await db.select().from(s.stays).where(eq(s.stays.reservationId, created.priyaNow.id));
  const [kavyaStay] = await db.select().from(s.stays).where(eq(s.stays.reservationId, created.kavyaNow.id));
  const [ishitaStay] = await db.select().from(s.stays).where(eq(s.stays.reservationId, created.ishitaNow.id));
  async function seedOrder(o: { stay?: typeof priyaStay; type: "DINE_IN" | "ROOM_SERVICE"; table?: string; guestName?: string; items: [string, number][]; status: string; billing: "ROOM_CHARGE" | "DIRECT"; paid?: boolean; when: Date }) {
    const lines = o.items.map(([n, qty]) => ({ menuItemId: menuBy(n).id, name: n, quantity: qty, unitPrice: menuBy(n).price, amount: round2(menuBy(n).price * qty) }));
    const subtotal = round2(lines.reduce((a, l) => a + l.amount, 0));
    const tax = round2(subtotal * 0.05);
    const [order] = await db
      .insert(s.orders)
      .values({
        code: code("OR", 6), orderType: o.type, tableNumber: o.table ?? null, stayId: o.stay?.id ?? null, roomId: o.stay?.roomId ?? null, guestName: o.guestName ?? "", subtotal, taxTotal: tax, total: round2(subtotal + tax),
        status: o.status, billing: o.billing, paymentStatus: o.billing === "DIRECT" ? (o.paid ? "PAID" : "UNPAID") : o.status === "SERVED" ? "POSTED_TO_ROOM" : "UNPAID", createdBy: staffUsers.restaurant.id, createdAt: o.when, updatedAt: o.when,
      })
      .returning();
    await db.insert(s.orderItems).values(lines.map((l) => ({ ...l, orderId: order.id })));
    if (o.status === "SERVED" && o.billing === "ROOM_CHARGE" && o.stay) {
      await db.insert(s.folioCharges).values({ stayId: o.stay.id, category: "FOOD", description: `${o.type === "ROOM_SERVICE" ? "In-room dining" : "Restaurant"} — ${order.code}`, quantity: 1, unitPrice: subtotal, amount: subtotal, sourceType: "ORDER", sourceId: String(order.id), postedBy: staffUsers.restaurant.id, createdAt: o.when });
    }
    if (o.billing === "DIRECT" && o.paid) {
      await db.insert(s.payments).values({ reference: code("PAY", 8), orderId: order.id, purpose: "ORDER", amount: order.total, method: "UPI", instrument: "UPI • diner@okhdfc", status: "SUCCESS", gatewayRef: `upi_${code("X", 10).slice(2).toLowerCase()}`, createdBy: staffUsers.restaurant.id, createdAt: o.when });
    }
    return order;
  }
  await seedOrder({ stay: priyaStay, type: "ROOM_SERVICE", items: [["Kosha Mangsho", 1], ["Fresh Lime Soda", 2]], status: "SERVED", billing: "ROOM_CHARGE", when: at(day(-1), "21:10") });
  await seedOrder({ stay: kavyaStay, type: "ROOM_SERVICE", items: [["Daab Chingri", 1], ["Paneer Butter Masala", 1], ["Mishti Doi Panna Cotta", 2]], status: "PREPARING", billing: "ROOM_CHARGE", when: new Date(Date.now() - 20 * 60_000) });
  await seedOrder({ stay: ishitaStay, type: "DINE_IN", table: "T7", items: [["Fish Fry, Calcutta-style", 1], ["Cold Brew Coffee", 1]], status: "SERVED", billing: "ROOM_CHARGE", when: at(day(-1), "13:30") });
  await seedOrder({ type: "DINE_IN", table: "T4", guestName: "Walk-in diner", items: [["Chicken Tikka", 2], ["Darjeeling First Flush", 2]], status: "SERVED", billing: "DIRECT", paid: true, when: at(day(-1), "20:05") });
  await seedOrder({ type: "DINE_IN", table: "T2", guestName: "Walk-in diners", items: [["Luchi & Cholar Dal", 2], ["Darjeeling First Flush", 2]], status: "PLACED", billing: "DIRECT", when: new Date(Date.now() - 5 * 60_000) });
  for (let i = 0; i < 14; i++) {
    const when = at(day(-2 - Math.floor(rand() * 25)), `${12 + Math.floor(rand() * 9)}:${String(Math.floor(rand() * 50)).padStart(2, "0")}`);
    await seedOrder({ type: "DINE_IN", table: `T${1 + Math.floor(rand() * 12)}`, guestName: "Diner", items: [[pick(menuRows).name, 1 + Math.floor(rand() * 2)], [pick(menuRows).name, 1]], status: "SERVED", billing: "DIRECT", paid: true, when });
  }

  const [transport] = await db
    .insert(s.serviceRequests)
    .values({ code: code("SR", 6), stayId: kavyaStay.id, guestId: kavya.id, roomId: kavyaStay.roomId, requestType: "TRANSPORT", department: "FRONT_DESK", description: "Car to Victoria Memorial at 10 am", priority: "NORMAL", status: "COMPLETED", assignedTo: reception.id, charge: 1800, resolutionNote: "Sedan arranged", completedAt: at(T, "10:00"), createdBy: kavya.id, createdAt: at(day(-1), "20:00") })
    .returning();
  await db.insert(s.folioCharges).values({ stayId: kavyaStay.id, category: "SERVICE", description: "Transport assistance", quantity: 1, unitPrice: 1800, amount: 1800, sourceType: "SERVICE_REQUEST", sourceId: String(transport.id), postedBy: reception.id });
  await db.insert(s.serviceRequests).values([
    { code: code("SR", 6), stayId: priyaStay.id, guestId: priya.id, roomId: priyaStay.roomId, requestType: "EXTRA_TOWELS", department: "HOUSEKEEPING", description: "Two extra bath towels, please", priority: "NORMAL", status: "OPEN", createdBy: priya.id, createdAt: new Date(Date.now() - 40 * 60_000) },
    { code: code("SR", 6), stayId: kavyaStay.id, guestId: kavya.id, roomId: kavyaStay.roomId, requestType: "WAKE_UP_CALL", department: "FRONT_DESK", description: "Wake-up call at 6:30 am", priority: "NORMAL", status: "ASSIGNED", assignedTo: staffUsers.reception2.id, preferredTime: at(day(1), "06:30"), createdBy: kavya.id },
  ]);

  /* Maintenance */
  const tech = staffUsers.maintenance.id;
  const tickets = await db
    .insert(s.maintenanceTickets)
    .values([
      { code: code("MT", 6), roomId: rooms["108"].id, issueType: "HVAC", description: "Air conditioner not cooling; compressor making a clicking noise.", priority: "HIGH", status: "IN_PROGRESS", outOfService: true, assignedTo: tech, reportedBy: hk, reportedAt: at(day(-1), "11:20") },
      { code: code("MT", 6), assetName: "Lobby espresso machine", issueType: "APPLIANCE", description: "Steam wand is leaking water.", priority: "NORMAL", status: "OPEN", reportedBy: staffUsers.restaurant.id, reportedAt: new Date(Date.now() - 3 * 3_600_000) },
      { code: code("MT", 6), roomId: rooms["205"].id, issueType: "PLUMBING", description: "Bathroom sink draining slowly.", priority: "LOW", status: "RESOLVED", assignedTo: tech, reportedBy: hk2, resolution: "Cleared the trap and replaced the washer.", reportedAt: at(day(-3), "09:00"), resolvedAt: at(day(-3), "12:40") },
      { code: code("MT", 6), roomId: rooms["301"].id, issueType: "ELECTRICAL", description: "Bedside reading lamp flickers.", priority: "LOW", status: "CLOSED", assignedTo: tech, reportedBy: hk, resolution: "Replaced LED driver.", reportedAt: at(day(-9), "10:00"), resolvedAt: at(day(-9), "11:30"), closedAt: at(day(-8), "09:00") },
    ])
    .returning();
  for (const t of tickets) {
    await db.insert(s.maintenanceUpdates).values({ ticketId: t.id, status: "OPEN", note: "Issue reported", actorId: t.reportedBy, createdAt: t.reportedAt });
    if (t.assignedTo) await db.insert(s.maintenanceUpdates).values({ ticketId: t.id, status: t.status, note: t.resolution || "Technician is on it", actorId: t.assignedTo, createdAt: t.resolvedAt ?? new Date() });
  }

  /* Reviews */
  const stayFor = async (resId: string) => (await db.select().from(s.stays).where(eq(s.stays.reservationId, resId)))[0];
  const reviewDefs: [string, typeof priya, number, number, number, number | null, string, string, string][] = [
    ["arjunPast", arjun, 5, 5, 5, 5, "APPROVED", "Old Calcutta, done beautifully", "The Heritage Suite is a time capsule — teak panelling, brass fittings that actually work, and a butler who remembered how I take my tea. Kosha mangsho at dinner was the best I have had outside a Bengali home."],
    ["emilyPast", emily, 4, 4, 5, 4, "APPROVED", "Calm base for exploring the city", "Compact but thoughtfully designed room, spotless and very quiet for Park Street. Staff arranged a heritage walk at short notice. Breakfast could open a little earlier."],
    ["kavyaPast", kavya, 5, 5, 5, 5, "APPROVED", "Perfect for a family trip", "The Garden Twin had plenty of space for the three of us and our daughter loved the courtyard. Housekeeping was quick and friendly."],
    ["sidPast", siddharth, 5, 5, 5, null, "APPROVED", "The penthouse is worth every rupee", "Hosted a small family dinner on the terrace — the team set everything up flawlessly. Private check-in and airport transfer made it effortless."],
    ["rahulPast", rahul, 3, 3, 4, 3, "PENDING", "Good stay, room a little dated", "Service was warm and quick, but the AC in our room was noisy at night. Location is excellent."],
    ["nandiniPast", nandini, 4, 4, 4, 5, "APPROVED", "Lovely staycation", "Nolen gur crème brûlée alone is worth a visit. Room was cosy and well kept."],
    ["vikramPast", vikram, 5, 4, 5, 5, "APPROVED", "Thoughtful, unhurried service", "Everyone from the front desk to the restaurant made us feel welcome. Will be back in winter."],
  ];
  for (const [key, guest, rating, room, service, dining, status, title, body] of reviewDefs) {
    const res = created[key];
    const stay = await stayFor(res.id);
    await db.insert(s.reviews).values({ stayId: stay.id, reservationId: res.id, guestId: guest.id, rating, roomRating: room, serviceRating: service, diningRating: dining, title, body, status, moderatedBy: status === "APPROVED" ? staffUsers.manager.id : null, createdAt: at(addDays(res.checkOut, 1), "19:00") });
  }

  /* Complaints */
  const [billingTicket] = await db
    .insert(s.tickets)
    .values({ code: code("TK", 6), requesterId: daniel.id, reservationId: created.danielPast.id, category: "BILLING", subject: "Charged twice for breakfast?", description: "My invoice seems to include a breakfast charge although breakfast was part of my rate.", priority: "NORMAL", status: "RESOLVED", assignedTo: staffUsers.manager.id, resolution: "Verified: the line was an in-room dining order on the second night, not breakfast. Shared the order slip with the guest.", createdAt: at(day(-3), "09:00"), updatedAt: at(day(-2), "12:00") })
    .returning();
  await db.insert(s.ticketUpdates).values([
    { ticketId: billingTicket.id, actorId: daniel.id, status: "OPEN", note: "Ticket created", createdAt: at(day(-3), "09:00") },
    { ticketId: billingTicket.id, actorId: staffUsers.manager.id, status: "RESOLVED", note: "Shared the signed order slip; the charge is correct.", createdAt: at(day(-2), "12:00") },
  ]);
  const [wifi] = await db
    .insert(s.tickets)
    .values({ code: code("TK", 6), requesterId: priya.id, reservationId: created.priyaNow.id, category: "ROOM", subject: "Wi-Fi drops in the evening", description: "The Wi-Fi in room 104 disconnects every few minutes after 9 pm. I need it for work calls.", priority: "HIGH", status: "OPEN", createdAt: new Date(Date.now() - 2 * 3_600_000) })
    .returning();
  await db.insert(s.ticketUpdates).values({ ticketId: wifi.id, actorId: priya.id, status: "OPEN", note: "Ticket created", createdAt: wifi.createdAt });

  /* Notifications for the demo guest */
  await notify({ userId: priya.id, eventType: "CHECK_IN", title: "Welcome to The Brass Key", message: "You are checked in to room 104. Check-out is in two days. Request anything from your reservation page.", relatedType: "reservation", relatedId: created.priyaNow.id });
  await notify({ userId: priya.id, eventType: "RESERVATION_CONFIRMED", title: `Reservation ${created.priyaFuture.code} confirmed`, message: `Heritage Suite, ${created.priyaFuture.checkIn} → ${created.priyaFuture.checkOut}. Winter in Calcutta offer applied.`, relatedType: "reservation", relatedId: created.priyaFuture.id });
  await notify({ userId: priya.id, eventType: "OFFER", title: `New offer: ${winter.name}`, message: `${winter.description} Use code ${winter.code}.` });
  await notifyRoleSeed(["HOUSEKEEPING"], "Room 106 needs cleaning", "Guest departed this morning. Departure clean due by 1 pm.");
  await notifyRoleSeed(["MAINTENANCE"], `Ticket ${tickets[0].code}: room 108 AC`, "Air conditioner not cooling. Room is out of service.");
  await notifyRoleSeed(["MANAGER", "RECEPTIONIST"], `New high-priority ticket ${wifi.code}`, "Wi-Fi drops in the evening (room 104).");

  async function notifyRoleSeed(roleKeys: string[], title: string, message: string) {
    for (const u of Object.values(staffUsers).filter((x) => roleKeys.includes(x.roleKey))) {
      await notify({ userId: u.id, eventType: "SYSTEM", title, message });
    }
  }

  await db.insert(s.auditLogs).values({ actorId: admin.id, actorName: "System", actorRole: "SYSTEM", action: "DATABASE_SEEDED", entityType: "system", source: "seed", newValue: { date: T } });
  console.log(`[seed] done in ${((Date.now() - started) / 1000).toFixed(1)}s — demo password for every account: ${DEMO_PASSWORD}`);
}

main()
  .catch((err) => {
    console.error("[seed] failed:", err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
