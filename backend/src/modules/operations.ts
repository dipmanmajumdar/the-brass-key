import { Router } from "express";
import { z } from "zod";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db/client.js";
import { folioCharges, housekeepingTasks, reservations, rooms, serviceRequests, shifts, staff, stays, users } from "../db/schema.js";
import { hasPerm, me, requireAuth, requirePerm, type AuthUser } from "../middleware/auth.js";
import { parseBody, parseQuery, zMoney, zPriority } from "../middleware/validate.js";
import { audit } from "../lib/audit.js";
import { code } from "../lib/codes.js";
import { today } from "../lib/dates.js";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../lib/errors.js";
import { notify, notifyRoles } from "../lib/notify.js";
import { setRoomStatus } from "../lib/roomStatus.js";

export const housekeepingRouter = Router();
export const servicesRouter = Router();

/** Staff of the given roles who are active and not marked absent/on leave today. */
export async function availableStaff(roleKeys: string[]) {
  const rows = await db
    .select({ id: users.id, fullName: users.fullName, role: users.roleKey, staffStatus: staff.status, attendance: shifts.attendance, shiftType: shifts.shiftType })
    .from(users)
    .innerJoin(staff, eq(staff.userId, users.id))
    .leftJoin(shifts, and(eq(shifts.staffId, staff.id), eq(shifts.dutyDate, today())))
    .where(and(inArray(users.roleKey, roleKeys), eq(users.accountStatus, "ACTIVE")))
    .orderBy(asc(users.fullName));
  return rows.map((r) => ({ ...r, available: r.staffStatus === "ACTIVE" && !["ABSENT", "LEAVE"].includes(r.attendance ?? "") }));
}

async function assertAssignable(userId: string, roleKeys: string[]) {
  const list = await availableStaff(roleKeys);
  const person = list.find((p) => p.id === userId);
  if (!person) throw badRequest("Selected person is not a member of the responsible department");
  if (!person.available) throw unprocessable(`${person.fullName} is unavailable today (${person.attendance === "LEAVE" || person.staffStatus === "ON_LEAVE" ? "on leave" : person.attendance === "ABSENT" ? "absent" : person.staffStatus.toLowerCase()})`);
}

/* ═════════════ Housekeeping (FR 1.15) ═════════════ */

const assignee = alias(users, "assignee");

housekeepingRouter.get("/staff", ...requirePerm("housekeeping.manage", "housekeeping.work"), async (_req, res) => {
  res.json({ items: await availableStaff(["HOUSEKEEPING"]) });
});

housekeepingRouter.get("/tasks", ...requirePerm("housekeeping.manage", "housekeeping.work"), async (req, res) => {
  const q = parseQuery(z.object({ status: z.string().optional(), mine: z.coerce.boolean().optional() }), req);
  const user = me(req);
  const onlyMine = q.mine || !hasPerm(user, "housekeeping.manage");
  const rows = await db
    .select({ t: housekeepingTasks, roomNumber: rooms.number, roomStatus: rooms.status, floor: rooms.floor, assigneeName: assignee.fullName })
    .from(housekeepingTasks)
    .innerJoin(rooms, eq(rooms.id, housekeepingTasks.roomId))
    .leftJoin(assignee, eq(assignee.id, housekeepingTasks.assignedTo))
    .where(
      and(
        q.status ? inArray(housekeepingTasks.status, q.status.split(",")) : undefined,
        onlyMine ? eq(housekeepingTasks.assignedTo, user.id) : undefined,
      ),
    )
    .orderBy(desc(housekeepingTasks.createdAt))
    .limit(200);
  res.json({ items: rows.map((r) => ({ ...r.t, roomNumber: r.roomNumber, roomStatus: r.roomStatus, floor: r.floor, assigneeName: r.assigneeName })) });
});

const TASK_TYPES = ["CLEANING", "LINEN_CHANGE", "INSPECTION", "TURN_DOWN", "SPECIAL_PREPARATION", "DEEP_CLEAN"] as const;

housekeepingRouter.post("/tasks", ...requirePerm("housekeeping.manage"), async (req, res) => {
  const body = parseBody(
    z.object({
      roomId: z.coerce.number().int().positive(),
      taskType: z.enum(TASK_TYPES),
      priority: zPriority.default("NORMAL"),
      assignedTo: z.uuid().optional().nullable(),
      dueAt: z.coerce.date().optional().nullable(),
      notes: z.string().trim().max(300).default(""),
    }),
    req,
  );
  const [room] = await db.select().from(rooms).where(eq(rooms.id, body.roomId));
  if (!room) throw notFound("Room");
  const dup = await db
    .select()
    .from(housekeepingTasks)
    .where(and(eq(housekeepingTasks.roomId, body.roomId), eq(housekeepingTasks.taskType, body.taskType), inArray(housekeepingTasks.status, ["PENDING", "IN_PROGRESS"])));
  if (dup.length) throw conflict(`An open ${body.taskType.replace(/_/g, " ").toLowerCase()} task already exists for room ${room.number}`);
  if (body.assignedTo) await assertAssignable(body.assignedTo, ["HOUSEKEEPING"]);
  const [row] = await db.insert(housekeepingTasks).values({ ...body, createdBy: me(req).id }).returning();
  if (body.assignedTo) {
    await notify({ userId: body.assignedTo, eventType: "HOUSEKEEPING_TASK", title: `New task: room ${room.number}`, message: `${body.taskType.replace(/_/g, " ")} (${body.priority.toLowerCase()} priority). ${body.notes}`, relatedType: "housekeeping_task", relatedId: String(row.id) });
  }
  await audit({ actor: me(req), action: "HK_TASK_CREATED", entityType: "housekeeping_task", entityId: row.id, newValue: row });
  res.status(201).json(row);
});

async function loadTask(id: number, user: AuthUser) {
  const [task] = await db.select().from(housekeepingTasks).where(eq(housekeepingTasks.id, id));
  if (!task) throw notFound("Task");
  if (!hasPerm(user, "housekeeping.manage") && task.assignedTo !== user.id) throw forbidden("This task is assigned to someone else");
  return task;
}

housekeepingRouter.patch("/tasks/:id", ...requirePerm("housekeeping.manage"), async (req, res) => {
  const task = await loadTask(Number(req.params.id), me(req));
  const body = parseBody(
    z.object({ assignedTo: z.uuid().nullable().optional(), priority: zPriority.optional(), dueAt: z.coerce.date().nullable().optional(), notes: z.string().trim().max(300).optional() }),
    req,
  );
  if (["DONE", "INSPECTED", "CANCELLED"].includes(task.status)) throw unprocessable("Closed tasks cannot be edited");
  if (body.assignedTo) await assertAssignable(body.assignedTo, ["HOUSEKEEPING"]);
  const [row] = await db.update(housekeepingTasks).set({ ...body, updatedAt: new Date() }).where(eq(housekeepingTasks.id, task.id)).returning();
  if (body.assignedTo && body.assignedTo !== task.assignedTo) {
    const [room] = await db.select().from(rooms).where(eq(rooms.id, task.roomId));
    await notify({ userId: body.assignedTo, eventType: "HOUSEKEEPING_TASK", title: `Task assigned: room ${room.number}`, message: `${task.taskType.replace(/_/g, " ")} — ${row.priority.toLowerCase()} priority.`, relatedType: "housekeeping_task", relatedId: String(task.id) });
  }
  await audit({ actor: me(req), action: "HK_TASK_UPDATED", entityType: "housekeeping_task", entityId: task.id, oldValue: task, newValue: row });
  res.json(row);
});

housekeepingRouter.post("/tasks/:id/:action", ...requirePerm("housekeeping.manage", "housekeeping.work"), async (req, res) => {
  const user = me(req);
  const task = await loadTask(Number(req.params.id), user);
  const action = String(req.params.action);
  const body = parseBody(z.object({ notes: z.string().trim().max(300).optional(), result: z.enum(["PASS", "FAIL"]).optional() }), req);
  const row = await db.transaction(async (tx) => {
    const [room] = await tx.select().from(rooms).where(eq(rooms.id, task.roomId));
    let patch: Partial<typeof housekeepingTasks.$inferInsert>;
    switch (action) {
      case "start":
        if (task.status !== "PENDING") throw unprocessable("Only pending tasks can be started");
        patch = { status: "IN_PROGRESS", startedAt: new Date(), assignedTo: task.assignedTo ?? user.id };
        if (["CLEANING", "DEEP_CLEAN"].includes(task.taskType) && ["VACANT", "INSPECTED"].includes(room.status)) {
          await setRoomStatus(tx, room.id, "CLEANING", { reason: `HK task #${task.id} started`, actorId: user.id });
        }
        break;
      case "complete":
        if (task.status !== "IN_PROGRESS") throw unprocessable("Start the task before completing it");
        patch = { status: "DONE", completedAt: new Date(), notes: body.notes ? `${task.notes}\n${body.notes}`.trim() : task.notes };
        await notifyRoles(["MANAGER"], { eventType: "HOUSEKEEPING_TASK", title: `Room ${room.number} ready for inspection`, message: `${task.taskType.replace(/_/g, " ")} completed by ${user.fullName}.` }, tx);
        break;
      case "inspect":
        if (!hasPerm(user, "housekeeping.manage")) throw forbidden("Only supervisors can inspect");
        if (task.status !== "DONE") throw unprocessable("Only completed tasks can be inspected");
        if (!body.result) throw badRequest("Select PASS or FAIL");
        if (body.result === "PASS") {
          patch = { status: "INSPECTED", inspectionResult: "PASS", inspectedBy: user.id };
          if (room.status === "CLEANING") await setRoomStatus(tx, room.id, "INSPECTED", { reason: `Inspection passed (task #${task.id})`, actorId: user.id });
        } else {
          patch = { status: "PENDING", inspectionResult: "FAIL", inspectedBy: user.id, startedAt: null, completedAt: null, notes: `${task.notes}\nRe-clean: ${body.notes ?? "failed inspection"}`.trim() };
          if (task.assignedTo) await notify({ userId: task.assignedTo, eventType: "HOUSEKEEPING_TASK", title: `Room ${room.number} failed inspection`, message: body.notes ?? "Please re-clean the room." }, tx);
        }
        break;
      case "cancel":
        if (!hasPerm(user, "housekeeping.manage")) throw forbidden();
        if (["INSPECTED", "CANCELLED"].includes(task.status)) throw unprocessable("Task is already closed");
        patch = { status: "CANCELLED" };
        break;
      default:
        throw notFound("Action");
    }
    const [updated] = await tx.update(housekeepingTasks).set({ ...patch, updatedAt: new Date() }).where(eq(housekeepingTasks.id, task.id)).returning();
    await audit({ actor: user, action: `HK_TASK_${action.toUpperCase()}`, entityType: "housekeeping_task", entityId: task.id, oldValue: { status: task.status }, newValue: { status: updated.status, result: body.result } }, tx);
    return updated;
  });
  res.json(row);
});

/* ═════════════ Guest service requests (FR 1.17) ═════════════ */

export const REQUEST_TYPES: Record<string, { label: string; department: string }> = {
  EXTRA_TOWELS: { label: "Extra towels", department: "HOUSEKEEPING" },
  EXTRA_AMENITIES: { label: "Special amenities", department: "HOUSEKEEPING" },
  ROOM_CLEANING: { label: "Room cleaning", department: "HOUSEKEEPING" },
  ROOM_SERVICE: { label: "In-room dining assistance", department: "RESTAURANT" },
  TRANSPORT: { label: "Transport assistance", department: "FRONT_DESK" },
  WAKE_UP_CALL: { label: "Wake-up call", department: "FRONT_DESK" },
  LAUNDRY: { label: "Laundry", department: "HOUSEKEEPING" },
  REPAIR: { label: "Something needs fixing", department: "MAINTENANCE" },
  OTHER: { label: "Other request", department: "FRONT_DESK" },
};
const DEPT_ROLES: Record<string, string[]> = {
  HOUSEKEEPING: ["HOUSEKEEPING"],
  RESTAURANT: ["RESTAURANT"],
  FRONT_DESK: ["RECEPTIONIST"],
  MAINTENANCE: ["MAINTENANCE"],
};

const requestSchema = z.object({
  requestType: z.enum(Object.keys(REQUEST_TYPES) as [string, ...string[]]),
  description: z.string().trim().max(500).default(""),
  priority: zPriority.default("NORMAL"),
  preferredTime: z.coerce.date().optional().nullable(),
});

async function createRequest(stayId: string, body: z.infer<typeof requestSchema>, actor: AuthUser) {
  const [stay] = await db.select().from(stays).where(eq(stays.id, stayId));
  if (!stay || stay.status !== "ACTIVE") throw unprocessable("Service requests can only be raised for an in-house stay");
  if (body.preferredTime && body.preferredTime.getTime() < Date.now() - 5 * 60_000) throw badRequest("Preferred time cannot be in the past");
  const dup = await db
    .select()
    .from(serviceRequests)
    .where(and(eq(serviceRequests.stayId, stayId), eq(serviceRequests.requestType, body.requestType), inArray(serviceRequests.status, ["OPEN", "ASSIGNED", "IN_PROGRESS"])));
  if (dup.length) throw conflict(`You already have an open "${REQUEST_TYPES[body.requestType].label.toLowerCase()}" request (${dup[0].code})`);
  const department = REQUEST_TYPES[body.requestType].department;
  const [room] = await db.select().from(rooms).where(eq(rooms.id, stay.roomId));
  const [row] = await db
    .insert(serviceRequests)
    .values({ ...body, code: code("SR", 6), stayId, guestId: stay.guestId, roomId: stay.roomId, department, createdBy: actor.id })
    .returning();
  await notifyRoles(DEPT_ROLES[department], { eventType: "SERVICE_REQUEST", title: `Room ${room.number}: ${REQUEST_TYPES[body.requestType].label}`, message: body.description || "New guest request", relatedType: "service_request", relatedId: String(row.id) });
  await audit({ actor, action: "SERVICE_REQUEST_CREATED", entityType: "service_request", entityId: row.id, newValue: row });
  return row;
}

servicesRouter.get("/types", (_req, res) => {
  res.json({ items: Object.entries(REQUEST_TYPES).map(([key, v]) => ({ key, ...v })) });
});

servicesRouter.post("/mine", requireAuth, async (req, res) => {
  const body = parseBody(requestSchema.extend({ reservationId: z.uuid() }), req);
  const [r] = await db.select().from(reservations).where(eq(reservations.id, body.reservationId));
  if (!r || r.guestId !== me(req).id) throw notFound("Reservation");
  const [stay] = await db.select().from(stays).where(and(eq(stays.reservationId, r.id), eq(stays.status, "ACTIVE")));
  if (!stay) throw unprocessable("Requests are available once you are checked in");
  res.status(201).json(await createRequest(stay.id, body, me(req)));
});

servicesRouter.get("/mine", requireAuth, async (req, res) => {
  const rows = await db
    .select({ s: serviceRequests, roomNumber: rooms.number })
    .from(serviceRequests)
    .innerJoin(rooms, eq(rooms.id, serviceRequests.roomId))
    .where(eq(serviceRequests.guestId, me(req).id))
    .orderBy(desc(serviceRequests.createdAt));
  res.json({ items: rows.map((r) => ({ ...r.s, roomNumber: r.roomNumber, label: REQUEST_TYPES[r.s.requestType]?.label })) });
});

servicesRouter.post("/", ...requirePerm("services.manage"), async (req, res) => {
  const body = parseBody(requestSchema.extend({ stayId: z.uuid() }), req);
  res.status(201).json(await createRequest(body.stayId, body, me(req)));
});

servicesRouter.get("/", ...requirePerm("services.manage"), async (req, res) => {
  const q = parseQuery(z.object({ status: z.string().optional(), department: z.string().optional() }), req);
  const rows = await db
    .select({ s: serviceRequests, roomNumber: rooms.number, guestName: users.fullName, assigneeName: assignee.fullName })
    .from(serviceRequests)
    .innerJoin(rooms, eq(rooms.id, serviceRequests.roomId))
    .innerJoin(users, eq(users.id, serviceRequests.guestId))
    .leftJoin(assignee, eq(assignee.id, serviceRequests.assignedTo))
    .where(
      and(
        q.status ? inArray(serviceRequests.status, q.status.split(",")) : undefined,
        q.department ? eq(serviceRequests.department, q.department) : undefined,
      ),
    )
    .orderBy(desc(serviceRequests.createdAt))
    .limit(200);
  res.json({ items: rows.map((r) => ({ ...r.s, roomNumber: r.roomNumber, guestName: r.guestName, assigneeName: r.assigneeName, label: REQUEST_TYPES[r.s.requestType]?.label })) });
});

servicesRouter.get("/staff/:department", ...requirePerm("services.manage"), async (req, res) => {
  const roles = DEPT_ROLES[String(req.params.department)];
  if (!roles) throw notFound("Department");
  res.json({ items: await availableStaff(roles) });
});

servicesRouter.patch("/:id", ...requirePerm("services.manage"), async (req, res) => {
  const body = parseBody(
    z.object({
      status: z.enum(["ASSIGNED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]).optional(),
      assignedTo: z.uuid().optional(),
      charge: zMoney.optional(),
      resolutionNote: z.string().trim().max(300).optional(),
    }),
    req,
  );
  const id = Number(req.params.id);
  const [sr] = await db.select().from(serviceRequests).where(eq(serviceRequests.id, id));
  if (!sr) throw notFound("Service request");
  if (["COMPLETED", "CANCELLED"].includes(sr.status)) throw unprocessable("This request is already closed");
  if (body.assignedTo) await assertAssignable(body.assignedTo, DEPT_ROLES[sr.department]);
  const row = await db.transaction(async (tx) => {
    const status = body.status ?? (body.assignedTo ? "ASSIGNED" : sr.status);
    const charge = body.charge ?? sr.charge;
    const [updated] = await tx
      .update(serviceRequests)
      .set({ status, assignedTo: body.assignedTo ?? sr.assignedTo, charge, resolutionNote: body.resolutionNote ?? sr.resolutionNote, completedAt: status === "COMPLETED" ? new Date() : null, updatedAt: new Date() })
      .where(eq(serviceRequests.id, id))
      .returning();
    if (status === "COMPLETED") {
      if (charge > 0) {
        const [stay] = await tx.select().from(stays).where(eq(stays.id, sr.stayId));
        if (stay.status !== "ACTIVE") throw unprocessable("Guest has checked out; the charge cannot be posted to the room");
        await tx.insert(folioCharges).values({ stayId: sr.stayId, category: "SERVICE", description: REQUEST_TYPES[sr.requestType]?.label ?? sr.requestType, quantity: 1, unitPrice: charge, amount: charge, sourceType: "SERVICE_REQUEST", sourceId: String(sr.id), postedBy: me(req).id });
      }
      await notify({ userId: sr.guestId, eventType: "SERVICE_REQUEST", title: `Request ${sr.code} completed`, message: `${REQUEST_TYPES[sr.requestType]?.label} has been completed.${charge > 0 ? ` ₹${charge} added to your room bill.` : ""}`, relatedType: "service_request", relatedId: String(sr.id) }, tx);
    }
    if (body.assignedTo && body.assignedTo !== sr.assignedTo) {
      const [room] = await tx.select().from(rooms).where(eq(rooms.id, sr.roomId));
      await notify({ userId: body.assignedTo, eventType: "SERVICE_REQUEST", title: `Assigned: room ${room.number}`, message: `${REQUEST_TYPES[sr.requestType]?.label}: ${sr.description}` }, tx);
    }
    await audit({ actor: me(req), action: "SERVICE_REQUEST_UPDATED", entityType: "service_request", entityId: id, oldValue: { status: sr.status }, newValue: { status, charge } }, tx);
    return updated;
  });
  res.json(row);
});

