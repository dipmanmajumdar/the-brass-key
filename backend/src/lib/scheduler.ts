import { and, desc, eq, gt, lte } from "drizzle-orm";
import { db } from "../db/client.js";
import { backups, roomBlocks, rooms } from "../db/schema.js";
import { today } from "./dates.js";
import { setRoomStatus } from "./roomStatus.js";
import { getSetting } from "./settings.js";

/** Applies room blocks whose period has started or ended (FR 1.6). */
export async function syncRoomBlocks() {
  const d = today();
  const expired = await db.select().from(roomBlocks).where(and(eq(roomBlocks.active, true), lte(roomBlocks.endDate, d)));
  for (const b of expired) {
    await db.transaction(async (tx) => {
      await tx.update(roomBlocks).set({ active: false, releasedAt: new Date() }).where(eq(roomBlocks.id, b.id));
      const [room] = await tx.select().from(rooms).where(eq(rooms.id, b.roomId));
      if (room?.status === "BLOCKED") await setRoomStatus(tx, room.id, "VACANT", { reason: "Block period ended" });
    });
  }
  const starting = await db.select().from(roomBlocks).where(and(eq(roomBlocks.active, true), lte(roomBlocks.startDate, d), gt(roomBlocks.endDate, d)));
  for (const b of starting) {
    const [room] = await db.select().from(rooms).where(eq(rooms.id, b.roomId));
    if (room && ["VACANT", "INSPECTED"].includes(room.status)) {
      await db.transaction((tx) => setRoomStatus(tx, room.id, "BLOCKED", { reason: `Blocked: ${b.reason}` }));
    }
  }
}

/** Runs a scheduled backup when the configured interval has elapsed (FR 1.30). */
export async function scheduledBackup() {
  const schedule = await getSetting("backup_schedule");
  if (schedule === "OFF") return;
  const intervalMs = (schedule === "WEEKLY" ? 7 : 1) * 86_400_000;
  const [last] = await db
    .select({ createdAt: backups.createdAt })
    .from(backups)
    .where(and(eq(backups.status, "COMPLETED"), eq(backups.trigger, "SCHEDULED")))
    .orderBy(desc(backups.createdAt))
    .limit(1);
  if (last && Date.now() - last.createdAt.getTime() < intervalMs) return;
  const { runBackup } = await import("../modules/insights.js");
  await runBackup("FULL", "SCHEDULED", null);
}

export function startScheduler() {
  const tick = async () => {
    for (const job of [syncRoomBlocks, scheduledBackup]) {
      try {
        await job();
      } catch (err) {
        console.error(`[scheduler] ${job.name} failed:`, (err as Error).message);
      }
    }
  };
  setTimeout(tick, 10_000);
  return setInterval(tick, 15 * 60_000);
}
