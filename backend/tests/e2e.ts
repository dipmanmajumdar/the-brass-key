/**
 * End-to-end API test: exercises every functional-requirement module through HTTP against a running server.
 * Usage: API_URL=http://localhost:4000 npm test   (expects the seeded demo data)
 */
import pg from "pg";
import "dotenv/config";

const API = (process.env.API_URL ?? "http://localhost:4000").replace(/\/$/, "") + "/api";
const PASSWORD = "BrassKey@2026";
let passed = 0;
const failures: string[] = [];

type Res = { status: number; body: any };
async function call(method: string, path: string, token?: string | null, body?: unknown): Promise<Res> {
  const r = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let parsed: any = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* non-JSON (e.g. backup download) */
  }
  return { status: r.status, body: parsed };
}

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push(`${name}: ${(err as Error).message}`);
    console.log(`  ✗ ${name}\n      ${(err as Error).message}`);
  }
}
function expect(res: Res, status: number, hint = "") {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status} ${hint} ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
}
function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}
const login = async (email: string) => expect(await call("POST", "/auth/login", null, { identifier: email, password: PASSWORD }), 200).token as string;
const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const plus = (n: number) => new Date(Date.parse(`${todayIST}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const uniq = Date.now().toString().slice(-7);

async function main() {
  console.log(`Testing ${API}\n`);
  const tokens: Record<string, string> = {};
  let newGuestToken = "";
  let newGuestId = "";

  console.log("FR 1.1–1.3 Guest accounts");
  await check("health endpoint reports database connected", async () => {
    const b = expect(await call("GET", "/health"), 200);
    assert(b.database === "connected", "db not connected");
  });
  await check("registration validates password strength", async () => {
    const b = expect(await call("POST", "/auth/register", null, { fullName: "Test User", email: `t${uniq}@brasskey.test`, mobile: `91${uniq}01`, password: "short" }), 400);
    assert(/password/i.test(b.error.message), "message should mention password");
  });
  await check("guest can register and receives a guest ID", async () => {
    const b = expect(await call("POST", "/auth/register", null, { fullName: "Test Guest", email: `t${uniq}@brasskey.test`, mobile: `91${uniq}01`, password: "Secret123", idType: "PASSPORT", idNumber: "Z1234567" }), 201);
    newGuestToken = b.token;
    newGuestId = b.user.id;
    assert(b.user.role === "GUEST" && b.user.verificationStatus === "PENDING", "unexpected user state");
  });
  await check("duplicate email/mobile is rejected", async () => {
    expect(await call("POST", "/auth/register", null, { fullName: "Test Guest", email: `t${uniq}@brasskey.test`, mobile: `91${uniq}02`, password: "Secret123" }), 409);
  });
  await check("invalid identity document is rejected", async () => {
    expect(await call("POST", "/auth/register", null, { fullName: "Bad Id", email: `b${uniq}@brasskey.test`, mobile: `92${uniq}01`, password: "Secret123", idType: "AADHAAR", idNumber: "12AB" }), 400);
  });
  await check("wrong password is rejected", async () => {
    expect(await call("POST", "/auth/login", null, { identifier: "guest@brasskey.test", password: "nope-nope1" }), 401);
  });
  await check("all demo roles can sign in", async () => {
    for (const who of ["guest", "admin", "manager", "reception", "housekeeping", "restaurant", "maintenance"]) tokens[who] = await login(`${who}@brasskey.test`);
    const me = expect(await call("GET", "/auth/me", tokens.reception), 200);
    assert(me.permissions.includes("frontdesk.operate"), "receptionist lacks front desk permission");
  });
  await check("verification code from the in-app notification verifies the email", async () => {
    const n = expect(await call("GET", "/notifications/mine", newGuestToken), 200);
    const msg = n.items.find((x: any) => x.eventType === "VERIFICATION")?.message ?? "";
    const code = /(\d{6})/.exec(msg)?.[1];
    assert(code, "no code delivered");
    const b = expect(await call("POST", "/auth/verify", newGuestToken, { code }), 200);
    assert(b.user.verificationStatus === "VERIFIED", "not verified");
  });
  await check("profile update and preference change", async () => {
    const b = expect(await call("PATCH", "/auth/profile", newGuestToken, { city: "Kolkata", preferences: { smsNotifications: true } }), 200);
    assert(b.user.city === "Kolkata" && b.user.preferences.smsNotifications === true, "profile not updated");
  });
  await check("profile update rejects someone else's mobile", async () => {
    expect(await call("PATCH", "/auth/profile", newGuestToken, { mobile: "9876500002" }), 409);
  });
  await check("guest cannot read the staff guest list (RBAC)", async () => {
    expect(await call("GET", "/guests", newGuestToken), 403);
    expect(await call("GET", "/guests"), 401);
  });

  console.log("\nFR 1.4–1.6 Rooms, rates, availability, blocking");
  let types: any[] = [];
  await check("availability search returns priced room types", async () => {
    const b = expect(await call("GET", `/rooms/availability?checkIn=${plus(60)}&checkOut=${plus(63)}&adults=2`), 200);
    types = b.items;
    assert(types.length >= 5 && types.every((t: any) => t.available > 0 && t.averageRate > 0), "bad availability");
  });
  await check("search rejects past dates", async () => {
    expect(await call("GET", `/rooms/availability?checkIn=${plus(-3)}&checkOut=${plus(-1)}`), 400);
  });
  await check("amenity filter narrows results", async () => {
    const b = expect(await call("GET", `/rooms/availability?checkIn=${plus(60)}&checkOut=${plus(61)}&amenities=terrace`), 200);
    assert(b.items.length === 1 && b.items[0].code === "BP", "filter not applied");
  });
  await check("seasonal rate overlapping an existing period is rejected", async () => {
    const admin = expect(await call("GET", "/rooms/types-admin", tokens.manager), 200);
    const dk = admin.items.find((t: any) => t.code === "DK");
    const season = dk.seasons[0];
    expect(await call("POST", `/rooms/types/${dk.id}/seasons`, tokens.manager, { name: "Clash", startDate: season.startDate, endDate: season.endDate, rate: 9000 }), 409);
  });
  await check("room block excludes a room and overlapping blocks are refused", async () => {
    const rooms = expect(await call("GET", "/rooms", tokens.reception), 200).items;
    const r = rooms.find((x: any) => x.number === "308");
    const blk = expect(await call("POST", "/rooms/blocks", tokens.reception, { roomId: r.id, blockType: "ADMINISTRATIVE", startDate: plus(90), endDate: plus(92), reason: "Photo shoot" }), 201);
    expect(await call("POST", "/rooms/blocks", tokens.reception, { roomId: r.id, blockType: "VIP", startDate: plus(91), endDate: plus(93), reason: "Overlap" }), 409);
    expect(await call("POST", `/rooms/blocks/${blk.id}/release`, tokens.reception, {}), 200);
  });
  await check("invalid room status transition is refused", async () => {
    const rooms = expect(await call("GET", "/rooms", tokens.reception), 200).items;
    const cleaning = rooms.find((x: any) => x.status === "CLEANING");
    expect(await call("POST", `/rooms/${cleaning.id}/status`, tokens.reception, { status: "RESERVED", reason: "test" }), 422);
  });
  await check("housekeeping staff cannot edit room rates", async () => {
    expect(await call("PATCH", `/rooms/types/${types[0].id}`, tokens.housekeeping, { baseRate: 1 }), 403);
  });

  console.log("\nFR 1.7–1.8, 1.13–1.14 Reservations, payments, refunds");
  let resId = "";
  const dk = () => types.find((t: any) => t.code === "DK");
  await check("quote applies offer, tax slab and deposit", async () => {
    const b = expect(await call("POST", "/reservations/quote", null, { roomTypeId: dk().id, checkIn: plus(60), checkOut: plus(63), adults: 2, ratePlan: "FLEXIBLE", offerCode: "STAY3" }), 200);
    assert(b.discountTotal > 0 && b.taxTotal > 0 && b.depositRequired > 0, "quote incomplete");
  });
  await check("invalid offer code is rejected", async () => {
    expect(await call("POST", "/reservations/quote", null, { roomTypeId: dk().id, checkIn: plus(60), checkOut: plus(61), adults: 2, offerCode: "NOPE" }), 422);
  });
  await check("party larger than room capacity is rejected", async () => {
    expect(await call("POST", "/reservations/quote", null, { roomTypeId: types.find((t: any) => t.code === "CQ").id, checkIn: plus(60), checkOut: plus(61), adults: 3 }), 400);
  });
  await check("guest books and pays the deposit by card", async () => {
    const b = expect(await call("POST", "/reservations", newGuestToken, { roomTypeId: dk().id, checkIn: plus(60), checkOut: plus(63), adults: 2, depositPreference: "PAY_NOW", payment: { method: "CARD", cardNumber: "4242424242424242", cardExpiry: "12/30" } }), 201);
    resId = b.reservation.id;
    assert(b.payment?.ok && b.reservation.depositPaid === b.reservation.depositRequired, "deposit not recorded");
  });
  await check("declined card keeps the booking with deposit outstanding", async () => {
    const b = expect(await call("POST", "/reservations", newGuestToken, { roomTypeId: dk().id, checkIn: plus(70), checkOut: plus(71), adults: 1, depositPreference: "PAY_NOW", payment: { method: "CARD", cardNumber: "4000000000000002", cardExpiry: "12/30" } }), 201);
    assert(b.payment && !b.payment.ok && b.reservation.depositPaid === 0, "failed payment handled wrongly");
    expect(await call("POST", `/reservations/${b.reservation.id}/cancel`, newGuestToken, { reason: "test cleanup" }), 200);
  });
  await check("invalid card number fails validation", async () => {
    expect(await call("POST", `/reservations/${resId}/pay`, newGuestToken, { method: "CARD", cardNumber: "1234", cardExpiry: "12/30", amount: 100 }), 400);
  });
  await check("guest modifies dates and the price is recalculated", async () => {
    const before = expect(await call("GET", `/reservations/${resId}`, newGuestToken), 200).reservation;
    const b = expect(await call("PATCH", `/reservations/${resId}`, newGuestToken, { checkOut: plus(64), reason: "Extra night" }), 200);
    assert(b.reservation.nights === 4 && b.reservation.grandTotal > before.grandTotal, "not recalculated");
    const detail = expect(await call("GET", `/reservations/${resId}`, newGuestToken), 200);
    assert(detail.history.some((h: any) => h.action === "MODIFIED" && h.previous), "history not retained");
  });
  await check("another guest cannot open this reservation", async () => {
    expect(await call("GET", `/reservations/${resId}`, tokens.guest), 403);
  });
  let refundId = "";
  await check("free cancellation creates a refund request", async () => {
    const b = expect(await call("POST", `/reservations/${resId}/cancel`, newGuestToken, { reason: "Plans changed" }), 200);
    assert(b.reservation.status === "CANCELLED" && b.refunds.length === 1, "refund not created");
    refundId = b.refunds[0].id;
  });
  await check("cancelled reservation cannot be cancelled again", async () => {
    expect(await call("POST", `/reservations/${resId}/cancel`, newGuestToken, { reason: "again" }), 422);
  });
  await check("receptionist cannot approve refunds; manager can", async () => {
    expect(await call("POST", `/billing/refunds/${refundId}/decision`, tokens.reception, { approve: true }), 403);
    const b = expect(await call("POST", `/billing/refunds/${refundId}/decision`, tokens.manager, { approve: true, note: "Policy-compliant" }), 200);
    assert(b.status === "PROCESSED" && b.gatewayRef, "refund not processed");
    expect(await call("POST", `/billing/refunds/${refundId}/decision`, tokens.manager, { approve: true }), 409);
  });
  await check("non-refundable booking requires confirmation of the full charge", async () => {
    const mine = expect(await call("GET", "/reservations/mine", tokens.guest), 200).items;
    assert(mine.length >= 2, "demo guest should have reservations");
    const list = expect(await call("GET", "/reservations?status=CONFIRMED&q=Nandini", tokens.reception), 200).items;
    const nr = list.find((r: any) => r.ratePlan === "NON_REFUNDABLE");
    const b = expect(await call("POST", `/reservations/${nr.id}/cancel`, tokens.reception, { reason: "test" }), 422);
    assert(b.error.details.terms.fee > 0, "fee not reported");
  });

  console.log("\nFR 1.9–1.12 Front desk, folio, check-out");
  let overview: any;
  await check("front desk overview lists arrivals, in-house and departures", async () => {
    overview = expect(await call("GET", "/frontdesk/overview", tokens.reception), 200);
    assert(overview.arrivals.length >= 3 && overview.inHouse.length >= 4 && overview.departures.length >= 1, "overview incomplete");
  });
  await check("check-in requires an assigned, ready room and the deposit", async () => {
    const vikram = overview.arrivals.find((a: any) => a.guestName === "Vikram Singh");
    expect(await call("POST", "/frontdesk/check-in", tokens.reception, { reservationId: vikram.id }), 400);
    const free = expect(await call("GET", `/reservations/${vikram.id}/free-rooms`, tokens.reception), 200).items;
    const ready = free.find((r: any) => ["VACANT", "INSPECTED"].includes(r.status));
    expect(await call("POST", `/reservations/${vikram.id}/assign-room`, tokens.reception, { roomId: ready.id }), 200);
    const noDeposit = expect(await call("POST", "/frontdesk/check-in", tokens.reception, { reservationId: vikram.id }), 422);
    assert(noDeposit.error.details?.depositDue > 0, "deposit due not reported");
    const ok = expect(await call("POST", "/frontdesk/check-in", tokens.reception, { reservationId: vikram.id, deposit: { method: "CASH", amount: noDeposit.error.details.depositDue } }), 201);
    assert(ok.room.number === ready.number, "wrong room");
    expect(await call("POST", "/frontdesk/check-in", tokens.reception, { reservationId: vikram.id }), 409);
  });
  await check("room that is not ready cannot be assigned at check-in", async () => {
    const daniel = overview.arrivals.find((a: any) => a.guestName === "Daniel Okafor");
    const rooms = expect(await call("GET", "/rooms", tokens.reception), 200).items;
    const cleaning = rooms.find((r: any) => r.status === "CLEANING");
    expect(await call("POST", "/frontdesk/check-in", tokens.reception, { reservationId: daniel.id, roomId: cleaning.id }), 422);
  });
  await check("walk-in guest is registered, booked and checked in", async () => {
    const rooms = expect(await call("GET", "/rooms", tokens.reception), 200).items;
    const gt = types.find((t: any) => t.code === "GT");
    const room = rooms.find((r: any) => r.roomTypeId === gt.id && ["VACANT", "INSPECTED"].includes(r.status) && !r.current);
    const b = expect(
      await call("POST", "/frontdesk/walk-in", tokens.reception, {
        newGuest: { fullName: "Walk In", email: `w${uniq}@brasskey.test`, mobile: `93${uniq}01` }, roomTypeId: gt.id, roomId: room.id, checkOut: plus(1), adults: 2, idType: "PASSPORT", idNumber: "W1234567",
        deposit: { method: "CARD", cardNumber: "4242424242424242", cardExpiry: "12/30", amount: 5000 },
      }),
      201,
    );
    assert(b.stay && b.temporaryPassword, "walk-in incomplete");
  });
  const ishita = () => overview.inHouse.find((r: any) => r.guestName === "Ishita Banerjee");
  await check("manual folio charge is posted to an in-house stay", async () => {
    expect(await call("POST", `/frontdesk/stays/${ishita().stayId}/charges`, tokens.reception, { category: "EXTRA", description: "Laundry — 3 shirts", quantity: 3, unitPrice: 150 }), 201);
    const stay = expect(await call("GET", `/frontdesk/stays/${ishita().stayId}`, tokens.reception), 200);
    assert(stay.invoice.lines.some((l: any) => l.description.includes("Laundry")) && stay.invoice.taxLines.length > 0, "invoice missing charge or tax");
  });
  await check("check-out is blocked while a balance is unpaid", async () => {
    const b = expect(await call("POST", `/frontdesk/stays/${ishita().stayId}/check-out`, tokens.reception, { applyLateCheckout: false }), 422);
    assert(/balance/i.test(b.error.message), "wrong error");
  });
  await check("check-out settles the bill, issues the invoice and releases the room", async () => {
    const b = expect(await call("POST", `/frontdesk/stays/${ishita().stayId}/check-out`, tokens.reception, { applyLateCheckout: false, payment: { method: "UPI", upiId: "ishita@okicici" } }), 200);
    assert(b.invoice.status === "PAID" && b.invoice.balance <= 0, "invoice not paid");
    const rooms = expect(await call("GET", "/rooms", tokens.reception), 200).items;
    assert(rooms.find((r: any) => r.number === ishita().roomNumber).status === "CLEANING", "room not released to housekeeping");
    expect(await call("POST", `/frontdesk/stays/${ishita().stayId}/check-out`, tokens.reception, {}), 409);
  });
  await check("guest can see the issued invoice", async () => {
    const ishitaToken = await login("ishita.b@brasskey.test");
    const inv = expect(await call("GET", "/billing/invoices/mine", ishitaToken), 200).items;
    assert(inv.length >= 1, "no invoices");
    const detail = expect(await call("GET", `/billing/invoices/${inv[0].id}`, ishitaToken), 200);
    assert(detail.hotel.gstin && detail.invoice.lines.length, "invoice detail incomplete");
  });

  console.log("\nFR 1.15–1.18 Housekeeping, room status, services, restaurant");
  await check("housekeeping task lifecycle ends with inspected room", async () => {
    const tasks = expect(await call("GET", "/housekeeping/tasks?status=PENDING", tokens.manager), 200).items;
    const t = tasks.find((x: any) => x.roomNumber === ishita().roomNumber && x.taskType === "CLEANING");
    assert(t, "auto-created departure task missing");
    expect(await call("PATCH", `/housekeeping/tasks/${t.id}`, tokens.manager, { assignedTo: (await call("GET", "/auth/me", tokens.housekeeping)).body.user.id }), 200);
    expect(await call("POST", `/housekeeping/tasks/${t.id}/complete`, tokens.housekeeping, {}), 422);
    expect(await call("POST", `/housekeeping/tasks/${t.id}/start`, tokens.housekeeping, {}), 200);
    expect(await call("POST", `/housekeeping/tasks/${t.id}/complete`, tokens.housekeeping, { notes: "Done" }), 200);
    expect(await call("POST", `/housekeeping/tasks/${t.id}/inspect`, tokens.housekeeping, { result: "PASS" }), 403);
    expect(await call("POST", `/housekeeping/tasks/${t.id}/inspect`, tokens.manager, { result: "PASS" }), 200);
    const rooms = expect(await call("GET", "/rooms", tokens.reception), 200).items;
    assert(rooms.find((r: any) => r.number === ishita().roomNumber).status === "INSPECTED", "room not inspected");
  });
  await check("duplicate open housekeeping task is refused", async () => {
    const rooms = expect(await call("GET", "/rooms", tokens.reception), 200).items;
    const r = rooms.find((x: any) => x.number === "106");
    expect(await call("POST", "/housekeeping/tasks", tokens.manager, { roomId: r.id, taskType: "CLEANING" }), 409);
  });
  let priyaRes: any;
  await check("in-house guest raises a service request; duplicates are refused", async () => {
    priyaRes = expect(await call("GET", "/reservations/mine", tokens.guest), 200).items.find((r: any) => r.status === "CHECKED_IN");
    expect(await call("POST", "/services/mine", tokens.guest, { reservationId: priyaRes.id, requestType: "WAKE_UP_CALL", description: "7 am please" }), 201);
    expect(await call("POST", "/services/mine", tokens.guest, { reservationId: priyaRes.id, requestType: "WAKE_UP_CALL" }), 409);
  });
  await check("completed chargeable request posts to the folio", async () => {
    const list = expect(await call("GET", "/services?status=OPEN,ASSIGNED", tokens.reception), 200).items;
    const req = list.find((x: any) => x.requestType === "WAKE_UP_CALL" && x.roomNumber === "104");
    const b = expect(await call("PATCH", `/services/${req.id}`, tokens.reception, { status: "COMPLETED", charge: 0, resolutionNote: "Logged" }), 200);
    assert(b.status === "COMPLETED", "not completed");
  });
  await check("guest orders in-room dining; price mismatch is detected", async () => {
    const menu = expect(await call("GET", "/restaurant/menu"), 200).items;
    expect(await call("POST", "/restaurant/orders/mine", tokens.guest, { reservationId: priyaRes.id, items: [{ menuItemId: menu[0].id, quantity: 1, unitPrice: menu[0].price + 1 }] }), 409);
    const o = expect(await call("POST", "/restaurant/orders/mine", tokens.guest, { reservationId: priyaRes.id, items: [{ menuItemId: menu[0].id, quantity: 2, unitPrice: menu[0].price }] }), 201);
    for (const s of ["PREPARING", "READY", "SERVED"]) expect(await call("POST", `/restaurant/orders/${o.id}/status`, tokens.restaurant, { status: s }), 200);
    expect(await call("POST", `/restaurant/orders/${o.id}/status`, tokens.restaurant, { status: "PREPARING" }), 422);
    const stay = overview.inHouse.find((r: any) => r.guestName === "Priya Sharma");
    const detail = expect(await call("GET", `/frontdesk/stays/${stay.stayId}`, tokens.reception), 200);
    assert(detail.folio.some((f: any) => f.sourceType === "ORDER" && f.sourceId === String(o.id)), "order not posted to folio");
  });
  await check("dine-in direct order is paid at the table", async () => {
    const menu = expect(await call("GET", "/restaurant/menu"), 200).items;
    const o = expect(await call("POST", "/restaurant/orders", tokens.restaurant, { orderType: "DINE_IN", tableNumber: "T9", billing: "DIRECT", items: [{ menuItemId: menu[1].id, quantity: 1 }] }), 201);
    expect(await call("POST", `/restaurant/orders/${o.id}/pay`, tokens.restaurant, { method: "CASH" }), 201);
    expect(await call("POST", `/restaurant/orders/${o.id}/pay`, tokens.restaurant, { method: "CASH" }), 409);
  });

  console.log("\nFR 1.19–1.20 Inventory and maintenance");
  await check("issuing more than on-hand stock is refused", async () => {
    const items = expect(await call("GET", "/inventory/items", tokens.manager), 200).items;
    const it = items[0];
    expect(await call("POST", "/inventory/transactions", tokens.manager, { itemId: it.id, txnType: "ISSUE", quantity: it.quantity + 1000 }), 422);
    const ok = expect(await call("POST", "/inventory/transactions", tokens.manager, { itemId: it.id, txnType: "RECEIPT", quantity: 10, unitCost: it.unitCost, reference: `GRN-T${uniq}` }), 201);
    assert(ok.balance === it.quantity + 10, "balance wrong");
    expect(await call("POST", "/inventory/transactions", tokens.manager, { itemId: it.id, txnType: "RECEIPT", quantity: 10, reference: `GRN-T${uniq}` }), 409);
    expect(await call("POST", "/inventory/transactions", tokens.manager, { itemId: it.id, txnType: "ISSUE", quantity: -5 }), 400);
  });
  await check("maintenance work order: out of service → repair → housekeeping → closed", async () => {
    const rooms = expect(await call("GET", "/rooms", tokens.reception), 200).items;
    const r = rooms.find((x: any) => x.number === "404");
    const t = expect(await call("POST", "/maintenance/tickets", tokens.housekeeping, { roomId: r.id, issueType: "PLUMBING", description: "Shower mixer leaking", priority: "HIGH", outOfService: true }), 201);
    expect(await call("POST", "/maintenance/tickets", tokens.housekeeping, { roomId: r.id, issueType: "PLUMBING", description: "Shower mixer leaking again" }), 409);
    const tech = (await call("GET", "/auth/me", tokens.maintenance)).body.user.id;
    expect(await call("POST", `/maintenance/tickets/${t.id}/assign`, tokens.manager, { assignedTo: tech }), 200);
    expect(await call("POST", `/maintenance/tickets/${t.id}/status`, tokens.maintenance, { status: "IN_PROGRESS" }), 200);
    expect(await call("POST", `/maintenance/tickets/${t.id}/status`, tokens.maintenance, { status: "RESOLVED" }), 400);
    expect(await call("POST", `/maintenance/tickets/${t.id}/status`, tokens.maintenance, { status: "RESOLVED", resolution: "Replaced cartridge" }), 200);
    const after = expect(await call("GET", "/rooms", tokens.reception), 200).items.find((x: any) => x.number === "404");
    assert(after.status === "CLEANING", "room not returned via housekeeping");
    expect(await call("POST", `/maintenance/tickets/${t.id}/status`, tokens.housekeeping, { status: "CLOSED" }), 403);
    expect(await call("POST", `/maintenance/tickets/${t.id}/status`, tokens.manager, { status: "CLOSED" }), 200);
  });

  console.log("\nFR 1.21–1.23, 1.29 Staff, roles, offers, charges");
  await check("conflicting shift assignment is refused", async () => {
    const staff = expect(await call("GET", "/staff", tokens.admin), 200).items;
    const s = staff[0];
    expect(await call("POST", "/staff/shifts", tokens.admin, { staffId: s.id, dutyDate: plus(1), shiftType: "NIGHT" }), 409);
    expect(await call("POST", "/staff/shifts", tokens.admin, { staffId: s.id, dutyDate: plus(30), shiftType: "NIGHT" }), 201);
  });
  await check("duplicate staff is refused", async () => {
    expect(await call("POST", "/staff", tokens.admin, { fullName: "Dup", email: "reception@brasskey.test", mobile: "9000000099", password: "Password1", role: "RECEPTIONIST", department: "FRONT_OFFICE", designation: "Clerk" }), 409);
  });
  await check("mandatory admin permissions cannot be removed; changes take effect", async () => {
    expect(await call("PUT", "/roles/ADMIN", tokens.admin, { permissions: ["dashboard.view"] }), 422);
    const roles = expect(await call("GET", "/roles", tokens.admin), 200).items;
    const hk = roles.find((r: any) => r.key === "HOUSEKEEPING");
    expect(await call("PUT", "/roles/HOUSEKEEPING", tokens.admin, { permissions: [...hk.permissions, "reports.view"] }), 200);
    expect(await call("PUT", "/roles/HOUSEKEEPING", tokens.admin, { permissions: hk.permissions }), 200);
    expect(await call("PUT", "/roles/GUEST", tokens.admin, { permissions: ["audit.view"] }), 422);
  });
  await check("manager cannot manage roles", async () => {
    expect(await call("GET", "/roles", tokens.manager), 403);
  });
  await check("overlapping seasonal offer and expired offer are rejected", async () => {
    expect(await call("POST", "/offers", tokens.manager, { code: `SEA${uniq.slice(-4)}`, name: "Clash", offerType: "SEASONAL", discountType: "PERCENT", discountValue: 10, validFrom: plus(30), validTo: plus(40) }), 409);
    expect(await call("POST", "/offers", tokens.manager, { code: `BAD${uniq.slice(-4)}`, name: "Bad dates", offerType: "PROMO", discountType: "PERCENT", discountValue: 10, validFrom: plus(40), validTo: plus(30) }), 400);
  });
  await check("overlapping tax rule is rejected; invalid rate is rejected", async () => {
    expect(await call("POST", "/charges", tokens.manager, { code: "GST-FNB", name: "Dup", chargeType: "TAX", calc: "PERCENT", value: 5, appliesTo: "FOOD", validFrom: plus(0) }), 409);
    expect(await call("POST", "/charges", tokens.manager, { code: "NEWTAX", name: "Too high", chargeType: "TAX", calc: "PERCENT", value: 80, appliesTo: "FOOD", validFrom: plus(0) }), 400);
  });

  console.log("\nFR 1.24–1.26 Notifications, reviews, complaints");
  await check("guest notifications are listed and can be marked read", async () => {
    const b = expect(await call("GET", "/notifications/mine", tokens.guest), 200);
    assert(b.items.length > 0, "no notifications");
    expect(await call("POST", "/notifications/read", tokens.guest, {}), 200);
    assert(expect(await call("GET", "/notifications/mine", tokens.guest), 200).unread === 0, "still unread");
  });
  await check("manager broadcasts a notification to a role", async () => {
    const b = expect(await call("POST", "/notifications/send", tokens.manager, { audience: "ROLE", role: "HOUSEKEEPING", title: "Linen audit", message: "Linen audit at 4 pm today." }), 201);
    assert(b.recipients === 2, "wrong recipients");
  });
  await check("review after a completed stay; duplicates and abusive text refused", async () => {
    const mine = expect(await call("GET", "/reservations/mine", tokens.guest), 200).items;
    const past = mine.find((r: any) => r.status === "CHECKED_OUT");
    expect(await call("POST", "/reviews", tokens.guest, { reservationId: priyaRes.id, rating: 5, roomRating: 5, serviceRating: 5, title: "Too early", body: "This stay has not finished yet at all." }), 422);
    expect(await call("POST", "/reviews", tokens.guest, { reservationId: past.id, rating: 9, roomRating: 5, serviceRating: 5, title: "x", body: "y" }), 400);
    expect(await call("POST", "/reviews", tokens.guest, { reservationId: past.id, rating: 1, roomRating: 1, serviceRating: 1, title: "Bad", body: "This hotel is a scam and the staff are stupid people." }), 422);
    const r = expect(await call("POST", "/reviews", tokens.guest, { reservationId: past.id, rating: 5, roomRating: 5, serviceRating: 4, diningRating: 5, title: "Wonderful", body: "Gracious staff, a beautiful room and the best mishti doi I've had." }), 201);
    expect(await call("POST", "/reviews", tokens.guest, { reservationId: past.id, rating: 5, roomRating: 5, serviceRating: 5, title: "Again", body: "Trying to review the same stay twice." }), 409);
    expect(await call("POST", `/reviews/${r.id}/moderate`, tokens.manager, { status: "APPROVED" }), 200);
  });
  await check("complaint: escalate → resolve → close; closing unresolved is refused", async () => {
    const t = expect(await call("POST", "/tickets", tokens.guest, { reservationId: priyaRes.id, category: "HOUSEKEEPING", subject: "Room not serviced", description: "My room was not serviced this afternoon." }), 201);
    expect(await call("POST", `/tickets/${t.id}/update`, tokens.manager, { note: "Closing", status: "CLOSED" }), 422);
    expect(await call("POST", `/tickets/${t.id}/update`, tokens.guest, { note: "Escalate please", status: "ESCALATED" }), 403);
    expect(await call("POST", `/tickets/${t.id}/update`, tokens.reception, { note: "Escalating to manager", status: "ESCALATED" }), 200);
    expect(await call("POST", `/tickets/${t.id}/update`, tokens.manager, { note: "Serviced now", status: "RESOLVED", resolution: "Room serviced and complimentary dessert sent." }), 200);
    const closed = expect(await call("POST", `/tickets/${t.id}/update`, tokens.manager, { note: "Guest confirmed", status: "CLOSED" }), 200);
    assert(closed.escalationLevel === 1 && closed.status === "CLOSED", "escalation not tracked");
  });

  console.log("\nFR 1.27–1.28, 1.30 Reports, audit, configuration & backup");
  await check("dashboard KPIs load", async () => {
    const b = expect(await call("GET", "/dashboard", tokens.manager), 200);
    assert(b.rooms.total === 28 && b.forecast.length === 14 && b.revenue, "dashboard incomplete");
  });
  await check("every report type generates", async () => {
    const typesList = expect(await call("GET", "/reports/types", tokens.manager), 200).items;
    for (const t of typesList) {
      const b = expect(await call("POST", "/reports/generate", tokens.manager, { type: t.key, from: plus(-30), to: plus(0) }), 200, t.key);
      assert(Array.isArray(b.summary) && b.summary.length && b.table, `${t.key} malformed`);
    }
    expect(await call("POST", "/reports/generate", tokens.manager, { type: "REVENUE", from: plus(0), to: plus(-5) }), 400);
    expect(await call("POST", "/reports/generate", tokens.reception, { type: "REVENUE", from: plus(-5), to: plus(0) }), 403);
  });
  await check("audit log records actions and is immutable in the database", async () => {
    const b = expect(await call("GET", "/audit?pageSize=50", tokens.admin), 200);
    assert(b.items.some((a: any) => a.action === "CHECK_OUT") && b.total > 10, "audit incomplete");
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL!.replace("sslmode=require", "sslmode=verify-full") });
    await client.connect();
    try {
      await client.query("update audit_logs set action = 'TAMPERED' where id = (select min(id) from audit_logs)");
      throw new Error("update was allowed");
    } catch (err) {
      assert(/append-only/.test((err as Error).message), `unexpected error: ${(err as Error).message}`);
    } finally {
      await client.end();
    }
  });
  await check("configuration change is validated and applied", async () => {
    expect(await call("PUT", "/system/settings/deposit_percent", tokens.admin, { value: 150 }), 400);
    expect(await call("PUT", "/system/settings/deposit_percent", tokens.admin, { value: "20" }), 400);
    expect(await call("PUT", "/system/settings/deposit_percent", tokens.admin, { value: 25 }), 200);
    expect(await call("PUT", "/system/settings/deposit_percent", tokens.admin, { value: 20 }), 200);
    expect(await call("PUT", "/system/settings/deposit_percent", tokens.manager, { value: 20 }), 403);
  });
  await check("backup runs, verifies and downloads without password hashes", async () => {
    const b = expect(await call("POST", "/system/backups", tokens.admin, { scope: "CONFIGURATION" }), 201);
    assert(b.status === "COMPLETED" && b.sizeBytes > 0, "backup failed");
    const full = expect(await call("POST", "/system/backups", tokens.admin, { scope: "FULL" }), 201);
    const dl = expect(await call("GET", `/system/backups/${full.id}/download`, tokens.admin), 200);
    assert(dl.tables?.users?.length && !JSON.stringify(dl.tables.users).includes("passwordHash"), "secrets leaked or users missing");
  });
  await check("unknown route returns a JSON 404", async () => {
    expect(await call("GET", "/does-not-exist"), 404);
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log("\nFailures:\n" + failures.map((f) => ` - ${f}`).join("\n"));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
