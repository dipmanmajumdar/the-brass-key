import { db, type Tx } from "../db/client.js";
import { notifications, users } from "../db/schema.js";
import { eq, inArray } from "drizzle-orm";

export type NotifyInput = {
  userId: string;
  eventType: string;
  title: string;
  message: string;
  relatedType?: string;
  relatedId?: string;
};

/**
 * Notification dispatcher (FR 1.24).
 * Every event is delivered in-app. If the user prefers email/SMS, an additional record is created for that
 * channel. No external email/SMS provider is configured in this deployment, so those deliveries are recorded
 * with status SIMULATED rather than claiming they were sent.
 */
export async function notify(input: NotifyInput, tx: Tx = db): Promise<void> {
  const [user] = await tx.select({ preferences: users.preferences }).from(users).where(eq(users.id, input.userId));
  if (!user) return;
  const base = {
    userId: input.userId,
    eventType: input.eventType,
    title: input.title,
    message: input.message,
    relatedType: input.relatedType ?? null,
    relatedId: input.relatedId ?? null,
  };
  const rows: (typeof notifications.$inferInsert)[] = [{ ...base, channel: "IN_APP", deliveryStatus: "DELIVERED" }];
  const prefs = user.preferences;
  if (prefs?.emailNotifications) rows.push({ ...base, channel: "EMAIL", deliveryStatus: "SIMULATED", readAt: new Date() });
  if (prefs?.smsNotifications) rows.push({ ...base, channel: "SMS", deliveryStatus: "SIMULATED", readAt: new Date() });
  await tx.insert(notifications).values(rows);
}

/** Notify every user holding one of the given roles (e.g. alert housekeeping staff). */
export async function notifyRoles(roleKeys: string[], input: Omit<NotifyInput, "userId">, tx: Tx = db) {
  const recipients = await tx.select({ id: users.id }).from(users).where(inArray(users.roleKey, roleKeys));
  for (const r of recipients) await notify({ ...input, userId: r.id }, tx);
}
