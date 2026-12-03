import { eq } from "drizzle-orm";
import { db, type Tx } from "../db/client.js";
import { settings } from "../db/schema.js";

/** Typed defaults for configurable hotel parameters (FR 1.30). */
export const SETTING_DEFAULTS = {
  hotel_name: { value: "The Brass Key", description: "Hotel display name" },
  hotel_address: { value: "14 Park Street, Kolkata, West Bengal 700016", description: "Postal address shown on invoices" },
  hotel_phone: { value: "+91 33 4000 1414", description: "Front desk phone" },
  hotel_email: { value: "stay@thebrasskey.example", description: "Front desk email" },
  gstin: { value: "19AABCT1414K1Z5", description: "GST registration number printed on invoices" },
  currency: { value: "INR", description: "Billing currency" },
  check_in_time: { value: "14:00", description: "Standard check-in time" },
  check_out_time: { value: "11:00", description: "Standard check-out time" },
  late_checkout_after_hour: { value: 13, description: "Hour (0-23) after which a late check-out fee applies" },
  deposit_percent: { value: 20, description: "Advance deposit (% of booking) required to guarantee a stay" },
  require_deposit_at_checkin: { value: true, description: "Collect the advance deposit at check-in if unpaid" },
  free_cancellation_hours: { value: 48, description: "Flexible-rate bookings cancel free until this many hours before arrival" },
  late_cancellation_nights: { value: 1, description: "Nights charged on late cancellation of flexible bookings" },
  non_refundable_discount_percent: { value: 10, description: "Discount for non-refundable rate plan" },
  max_stay_nights: { value: 30, description: "Maximum nights per reservation" },
  booking_window_days: { value: 365, description: "How far ahead guests can book" },
  require_email_verification: { value: false, description: "Block login until email is verified" },
  max_failed_logins: { value: 5, description: "Failed attempts before an account is blocked" },
  backup_schedule: { value: "DAILY", description: "Automatic backup frequency: OFF, DAILY or WEEKLY" },
  backup_retention_days: { value: 14, description: "Days to keep backups" },
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;
type SettingValue<K extends SettingKey> = (typeof SETTING_DEFAULTS)[K]["value"] extends number
  ? number
  : (typeof SETTING_DEFAULTS)[K]["value"] extends boolean
    ? boolean
    : string;

export async function getSetting<K extends SettingKey>(key: K, tx: Tx = db): Promise<SettingValue<K>> {
  const [row] = await tx.select().from(settings).where(eq(settings.key, key));
  return (row?.value ?? SETTING_DEFAULTS[key].value) as SettingValue<K>;
}

export async function getAllSettings(tx: Tx = db) {
  const rows = await tx.select().from(settings);
  const map = new Map(rows.map((r) => [r.key, r]));
  return (Object.keys(SETTING_DEFAULTS) as SettingKey[]).map((key) => ({
    key,
    value: map.get(key)?.value ?? SETTING_DEFAULTS[key].value,
    description: SETTING_DEFAULTS[key].description,
    updatedAt: map.get(key)?.updatedAt ?? null,
  }));
}
