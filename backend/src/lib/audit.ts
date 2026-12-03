import { db, type Tx } from "../db/client.js";
import { auditLogs } from "../db/schema.js";
import type { AuthUser } from "../middleware/auth.js";

type AuditInput = {
  actor?: AuthUser | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  oldValue?: unknown;
  newValue?: unknown;
  source?: string;
  result?: "SUCCESS" | "FAILURE";
};

const SENSITIVE = new Set(["passwordHash", "password", "verificationCode", "payload"]);

function scrub(value: unknown): unknown {
  if (value === undefined) return null;
  return JSON.parse(
    JSON.stringify(value, (k, v) => (SENSITIVE.has(k) ? "[redacted]" : v)),
  );
}

/** Writes an immutable audit record (FR 1.28). Never throws into the caller's flow. */
export async function audit(input: AuditInput, tx: Tx = db): Promise<void> {
  try {
    await tx.insert(auditLogs).values({
      actorId: input.actor?.id ?? null,
      actorName: input.actor?.fullName ?? null,
      actorRole: input.actor?.role ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId != null ? String(input.entityId) : null,
      oldValue: scrub(input.oldValue),
      newValue: scrub(input.newValue),
      source: input.source ?? "api",
      result: input.result ?? "SUCCESS",
    });
  } catch (err) {
    if (tx !== db) throw err; // inside a transaction the caller must know the audit failed
    console.error("[audit] failed to record", input.action, (err as Error).message);
  }
}
