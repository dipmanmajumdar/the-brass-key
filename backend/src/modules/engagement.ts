import { Router } from "express";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db/client.js";
import { notifications, reservations, reviews, roomTypes, stays, ticketUpdates, tickets, users } from "../db/schema.js";
import { hasPerm, me, requireAuth, requirePerm } from "../middleware/auth.js";
import { parseBody, parseQuery, zPage, zPriority } from "../middleware/validate.js";
import { audit } from "../lib/audit.js";
import { code } from "../lib/codes.js";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../lib/errors.js";
import { notify, notifyRoles } from "../lib/notify.js";

export const notificationsRouter = Router();
export const reviewsRouter = Router();
export const ticketsRouter = Router();

/* ═════════════ Notifications (FR 1.24) ═════════════ */

notificationsRouter.get("/mine", requireAuth, async (req, res) => {
  const rows = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, me(req).id), eq(notifications.channel, "IN_APP")))
    .orderBy(desc(notifications.createdAt))
    .limit(60);
  const [{ unread }] = await db
    .select({ unread: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, me(req).id), eq(notifications.channel, "IN_APP"), isNull(notifications.readAt)));
  res.json({ items: rows, unread });
});

notificationsRouter.post("/read", requireAuth, async (req, res) => {
  const body = parseBody(z.object({ ids: z.array(z.coerce.number().int()).optional() }), req);
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, me(req).id), isNull(notifications.readAt), body.ids?.length ? inArray(notifications.id, body.ids) : undefined));
  res.json({ ok: true });
});

notificationsRouter.get("/", ...requirePerm("notifications.send"), async (req, res) => {
  const q = parseQuery(zPage.extend({ channel: z.string().optional(), eventType: z.string().optional() }), req);
  const where = and(q.channel ? eq(notifications.channel, q.channel) : undefined, q.eventType ? eq(notifications.eventType, q.eventType) : undefined);
  const rows = await db
    .select({ n: notifications, name: users.fullName, role: users.roleKey })
    .from(notifications)
    .innerJoin(users, eq(users.id, notifications.userId))
    .where(where)
    .orderBy(desc(notifications.createdAt))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(notifications).where(where);
  const stats = await db
    .select({ channel: notifications.channel, status: notifications.deliveryStatus, n: sql<number>`count(*)::int` })
    .from(notifications)
    .groupBy(notifications.channel, notifications.deliveryStatus);
  res.json({ items: rows.map((r) => ({ ...r.n, recipientName: r.name, recipientRole: r.role })), total, stats });
});

notificationsRouter.post("/send", ...requirePerm("notifications.send"), async (req, res) => {
  const body = parseBody(
    z
      .object({
        audience: z.enum(["USER", "ROLE"]),
        userId: z.uuid().optional(),
        role: z.string().optional(),
        title: z.string().trim().min(3, "Add a title").max(100),
        message: z.string().trim().min(5, "Message is too short").max(1000),
      })
      .refine((b) => (b.audience === "USER" ? !!b.userId : !!b.role), { message: "Choose a recipient", path: ["userId"] }),
    req,
  );
  let count = 1;
  if (body.audience === "USER") {
    const [u] = await db.select().from(users).where(eq(users.id, body.userId!));
    if (!u) throw badRequest("Invalid recipient");
    await notify({ userId: u.id, eventType: "ADMIN_MESSAGE", title: body.title, message: body.message });
  } else {
    const recipients = await db.select({ id: users.id }).from(users).where(eq(users.roleKey, body.role!));
    if (!recipients.length) throw badRequest("No users hold this role");
    count = recipients.length;
    await notifyRoles([body.role!], { eventType: "ADMIN_MESSAGE", title: body.title, message: body.message });
  }
  await audit({ actor: me(req), action: "NOTIFICATION_SENT", entityType: "notification", newValue: { ...body, recipients: count } });
  res.status(201).json({ recipients: count });
});

/* ═════════════ Reviews & feedback (FR 1.25) ═════════════ */

const BLOCKED_WORDS = ["idiot", "stupid", "scam", "fraud", "hate you", "f***", "fuck", "shit", "bastard"];

reviewsRouter.get("/", async (_req, res) => {
  const rows = await db
    .select({ r: reviews, guest: users.fullName, city: users.city, typeName: roomTypes.name })
    .from(reviews)
    .innerJoin(users, eq(users.id, reviews.guestId))
    .innerJoin(reservations, eq(reservations.id, reviews.reservationId))
    .innerJoin(roomTypes, eq(roomTypes.id, reservations.roomTypeId))
    .where(eq(reviews.status, "APPROVED"))
    .orderBy(desc(reviews.createdAt))
    .limit(30);
  const [summary] = await db
    .select({ avg: sql<string>`coalesce(avg(${reviews.rating}),0)::numeric(3,2)`, n: sql<number>`count(*)::int` })
    .from(reviews)
    .where(eq(reviews.status, "APPROVED"));
  res.json({
    items: rows.map((r) => ({ ...r.r, guestName: `${r.guest.split(" ")[0]} ${r.guest.split(" ").slice(-1)[0]?.[0] ?? ""}.`, city: r.city, typeName: r.typeName })),
    average: Number(summary.avg),
    count: summary.n,
  });
});

reviewsRouter.post("/", requireAuth, async (req, res) => {
  const body = parseBody(
    z.object({
      reservationId: z.uuid(),
      rating: z.coerce.number().int().min(1, "Rating must be between 1 and 5").max(5, "Rating must be between 1 and 5"),
      roomRating: z.coerce.number().int().min(1).max(5),
      serviceRating: z.coerce.number().int().min(1).max(5),
      diningRating: z.coerce.number().int().min(1).max(5).optional().nullable(),
      title: z.string().trim().min(3, "Add a short title").max(100),
      body: z.string().trim().min(20, "Tell us a little more (at least 20 characters)").max(2000),
    }),
    req,
  );
  const [r] = await db.select().from(reservations).where(eq(reservations.id, body.reservationId));
  if (!r || r.guestId !== me(req).id) throw notFound("Reservation");
  const [stay] = await db.select().from(stays).where(eq(stays.reservationId, r.id));
  if (!stay || stay.status !== "COMPLETED") throw unprocessable("Reviews can be submitted after your stay is completed");
  const [dup] = await db.select().from(reviews).where(eq(reviews.stayId, stay.id));
  if (dup) throw conflict("You have already reviewed this stay");
  const text = `${body.title} ${body.body}`.toLowerCase();
  if (BLOCKED_WORDS.some((w) => text.includes(w))) throw unprocessable("Your review contains language we cannot publish. Please rephrase it.");
  const [row] = await db
    .insert(reviews)
    .values({ ...body, diningRating: body.diningRating ?? null, stayId: stay.id, guestId: me(req).id })
    .returning();
  await audit({ actor: me(req), action: "REVIEW_SUBMITTED", entityType: "review", entityId: row.id });
  res.status(201).json(row);
});

reviewsRouter.get("/moderation", ...requirePerm("reviews.moderate"), async (req, res) => {
  const q = parseQuery(z.object({ status: z.string().optional() }), req);
  const rows = await db
    .select({ r: reviews, guest: users.fullName, code: reservations.code, typeName: roomTypes.name })
    .from(reviews)
    .innerJoin(users, eq(users.id, reviews.guestId))
    .innerJoin(reservations, eq(reservations.id, reviews.reservationId))
    .innerJoin(roomTypes, eq(roomTypes.id, reservations.roomTypeId))
    .where(q.status ? eq(reviews.status, q.status) : undefined)
    .orderBy(desc(reviews.createdAt))
    .limit(100);
  const summary = await db
    .select({
      avg: sql<string>`coalesce(avg(${reviews.rating}),0)::numeric(3,2)`,
      room: sql<string>`coalesce(avg(${reviews.roomRating}),0)::numeric(3,2)`,
      service: sql<string>`coalesce(avg(${reviews.serviceRating}),0)::numeric(3,2)`,
      dining: sql<string>`coalesce(avg(${reviews.diningRating}),0)::numeric(3,2)`,
      n: sql<number>`count(*)::int`,
    })
    .from(reviews)
    .where(eq(reviews.status, "APPROVED"));
  res.json({
    items: rows.map((r) => ({ ...r.r, guestName: r.guest, reservationCode: r.code, typeName: r.typeName })),
    summary: { average: Number(summary[0].avg), room: Number(summary[0].room), service: Number(summary[0].service), dining: Number(summary[0].dining), count: summary[0].n },
  });
});

reviewsRouter.post("/:id/moderate", ...requirePerm("reviews.moderate"), async (req, res) => {
  const id = Number(req.params.id);
  const body = parseBody(z.object({ status: z.enum(["APPROVED", "REJECTED"]), note: z.string().trim().max(300).optional() }), req);
  const [old] = await db.select().from(reviews).where(eq(reviews.id, id));
  if (!old) throw notFound("Review");
  const [row] = await db.update(reviews).set({ status: body.status, moderationNote: body.note ?? null, moderatedBy: me(req).id }).where(eq(reviews.id, id)).returning();
  await audit({ actor: me(req), action: `REVIEW_${body.status}`, entityType: "review", entityId: id, oldValue: old.status, newValue: body.status });
  res.json(row);
});

/* ═════════════ Complaints & support (FR 1.26) ═════════════ */

const assignee = alias(users, "assignee");

ticketsRouter.post("/", requireAuth, async (req, res) => {
  const body = parseBody(
    z.object({
      reservationId: z.uuid().optional().nullable(),
      category: z.enum(["ROOM", "SERVICE", "BILLING", "PAYMENT", "HOUSEKEEPING", "OTHER"]),
      subject: z.string().trim().min(4, "Add a subject").max(120),
      description: z.string().trim().min(10, "Describe the issue (at least 10 characters)").max(2000),
      evidenceUrl: z.url("Evidence must be a valid link").optional().nullable().or(z.literal("").transform(() => null)),
      priority: zPriority.default("NORMAL"),
    }),
    req,
  );
  const user = me(req);
  if (body.reservationId) {
    const [r] = await db.select().from(reservations).where(eq(reservations.id, body.reservationId));
    if (!r) throw badRequest("Invalid reservation");
    if (r.guestId !== user.id && !hasPerm(user, "tickets.manage")) throw forbidden("You can only raise tickets for your own reservations");
  }
  const [row] = await db
    .insert(tickets)
    .values({ ...body, reservationId: body.reservationId ?? null, evidenceUrl: body.evidenceUrl ?? null, code: code("TK", 6), requesterId: user.id })
    .returning();
  await db.insert(ticketUpdates).values({ ticketId: row.id, actorId: user.id, status: "OPEN", note: "Ticket created" });
  await notifyRoles(["MANAGER", "RECEPTIONIST"], { eventType: "COMPLAINT", title: `New ${body.priority.toLowerCase()} ticket ${row.code}`, message: body.subject, relatedType: "ticket", relatedId: String(row.id) });
  await notify({ userId: user.id, eventType: "COMPLAINT", title: `We received your ticket ${row.code}`, message: "Our team will respond shortly." });
  await audit({ actor: user, action: "TICKET_CREATED", entityType: "ticket", entityId: row.id, newValue: { code: row.code, category: row.category } });
  res.status(201).json(row);
});

ticketsRouter.get("/mine", requireAuth, async (req, res) => {
  const rows = await db.select().from(tickets).where(eq(tickets.requesterId, me(req).id)).orderBy(desc(tickets.createdAt));
  res.json({ items: rows });
});

ticketsRouter.get("/", ...requirePerm("tickets.manage"), async (req, res) => {
  const q = parseQuery(z.object({ status: z.string().optional() }), req);
  const rows = await db
    .select({ t: tickets, requester: users.fullName, assigneeName: assignee.fullName, code: reservations.code })
    .from(tickets)
    .innerJoin(users, eq(users.id, tickets.requesterId))
    .leftJoin(assignee, eq(assignee.id, tickets.assignedTo))
    .leftJoin(reservations, eq(reservations.id, tickets.reservationId))
    .where(q.status ? inArray(tickets.status, q.status.split(",")) : undefined)
    .orderBy(desc(tickets.updatedAt))
    .limit(200);
  const handlers = await db.select({ id: users.id, fullName: users.fullName, role: users.roleKey }).from(users).where(inArray(users.roleKey, ["RECEPTIONIST", "MANAGER", "ADMIN"]));
  res.json({ items: rows.map((r) => ({ ...r.t, requesterName: r.requester, assigneeName: r.assigneeName, reservationCode: r.code })), handlers });
});

ticketsRouter.get("/:id", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const [t] = await db.select().from(tickets).where(eq(tickets.id, id));
  if (!t) throw notFound("Ticket");
  const user = me(req);
  if (t.requesterId !== user.id && !hasPerm(user, "tickets.manage")) throw forbidden();
  const updates = await db
    .select({ u: ticketUpdates, actor: users.fullName, role: users.roleKey })
    .from(ticketUpdates)
    .leftJoin(users, eq(users.id, ticketUpdates.actorId))
    .where(eq(ticketUpdates.ticketId, id))
    .orderBy(ticketUpdates.createdAt);
  res.json({ ticket: t, updates: updates.map((u) => ({ ...u.u, actorName: u.actor, actorRole: u.role })) });
});

ticketsRouter.post("/:id/update", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const body = parseBody(
    z.object({
      note: z.string().trim().min(2, "Write a note").max(1000),
      status: z.enum(["IN_PROGRESS", "ESCALATED", "RESOLVED", "CLOSED"]).optional(),
      assignedTo: z.uuid().optional(),
      resolution: z.string().trim().max(1000).optional(),
    }),
    req,
  );
  const user = me(req);
  const [t] = await db.select().from(tickets).where(eq(tickets.id, id));
  if (!t) throw notFound("Ticket");
  const staffUser = hasPerm(user, "tickets.manage");
  if (t.requesterId !== user.id && !staffUser) throw forbidden();
  if (!staffUser && (body.status || body.assignedTo)) throw forbidden("Only staff can change ticket status");
  if (t.status === "CLOSED") throw unprocessable("This ticket is closed");
  if (body.status === "RESOLVED" && !body.resolution) throw badRequest("Add resolution notes");
  if (body.status === "CLOSED" && t.status !== "RESOLVED") throw unprocessable("Unresolved escalation: resolve the ticket before closing it");
  const status = body.status ?? (staffUser && t.status === "OPEN" ? "IN_PROGRESS" : t.status);
  const row = await db.transaction(async (tx) => {
    const [u] = await tx
      .update(tickets)
      .set({
        status,
        assignedTo: body.assignedTo ?? t.assignedTo ?? (staffUser ? user.id : null),
        escalationLevel: body.status === "ESCALATED" ? t.escalationLevel + 1 : t.escalationLevel,
        resolution: body.resolution ?? t.resolution,
        closedAt: status === "CLOSED" ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(tickets.id, id))
      .returning();
    await tx.insert(ticketUpdates).values({ ticketId: id, actorId: user.id, status, note: body.note });
    if (body.status === "ESCALATED") await notifyRoles(["MANAGER"], { eventType: "COMPLAINT", title: `Escalated: ${t.code}`, message: body.note }, tx);
    if (staffUser && t.requesterId !== user.id) {
      await notify({ userId: t.requesterId, eventType: "COMPLAINT", title: `Update on ${t.code}`, message: body.note, relatedType: "ticket", relatedId: String(id) }, tx);
    }
    await audit({ actor: user, action: "TICKET_UPDATED", entityType: "ticket", entityId: id, oldValue: { status: t.status }, newValue: { status } }, tx);
    return u;
  });
  res.json(row);
});
