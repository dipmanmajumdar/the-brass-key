import { eq } from "drizzle-orm";
import { type Tx } from "../db/client.js";
import { roomStatusHistory, rooms } from "../db/schema.js";
import { notFound, unprocessable } from "./errors.js";

export const ROOM_STATUSES = ["VACANT", "RESERVED", "OCCUPIED", "CLEANING", "INSPECTED", "OUT_OF_SERVICE", "BLOCKED"] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

/** Allowed operational transitions (FR 1.16). */
export const TRANSITIONS: Record<RoomStatus, RoomStatus[]> = {
  VACANT: ["RESERVED", "OCCUPIED", "CLEANING", "OUT_OF_SERVICE", "BLOCKED"],
  RESERVED: ["OCCUPIED", "VACANT", "CLEANING", "OUT_OF_SERVICE"],
  OCCUPIED: ["CLEANING"],
  CLEANING: ["INSPECTED", "OUT_OF_SERVICE"],
  INSPECTED: ["VACANT", "RESERVED", "OCCUPIED", "CLEANING", "OUT_OF_SERVICE", "BLOCKED"],
  OUT_OF_SERVICE: ["CLEANING", "VACANT"],
  BLOCKED: ["VACANT", "CLEANING"],
};

/** Ready for a guest to move in. */
export const READY_STATUSES: RoomStatus[] = ["VACANT", "INSPECTED", "RESERVED"];

export async function setRoomStatus(
  tx: Tx,
  roomId: number,
  to: RoomStatus,
  opts: { reason: string; actorId?: string | null; force?: boolean },
) {
  const [room] = await tx.select().from(rooms).where(eq(rooms.id, roomId));
  if (!room) throw notFound("Room");
  const from = room.status as RoomStatus;
  if (from === to) return room;
  if (!opts.force && !TRANSITIONS[from].includes(to)) {
    throw unprocessable(`Room ${room.number} cannot move from ${from.replace(/_/g, " ")} to ${to.replace(/_/g, " ")}`);
  }
  const [updated] = await tx.update(rooms).set({ status: to, updatedAt: new Date() }).where(eq(rooms.id, roomId)).returning();
  await tx.insert(roomStatusHistory).values({ roomId, fromStatus: from, toStatus: to, reason: opts.reason, changedBy: opts.actorId ?? null });
  return updated;
}
