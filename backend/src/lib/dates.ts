const DAY = 86_400_000;
export const HOTEL_TZ = "Asia/Kolkata";

/** Today's date (YYYY-MM-DD) in the hotel's time zone. */
export function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: HOTEL_TZ }).format(new Date());
}

/** Current hour (0-23) in the hotel's time zone. */
export function hotelHour(d = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: HOTEL_TZ, hour: "2-digit", hour12: false }).format(d));
}

export function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return new Date(d.getTime() + days * DAY).toISOString().slice(0, 10);
}

export function nightsBetween(checkIn: string, checkOut: string): number {
  return Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / DAY);
}

export function eachNight(checkIn: string, checkOut: string): string[] {
  const out: string[] = [];
  for (let d = checkIn; d < checkOut; d = addDays(d, 1)) out.push(d);
  return out;
}

export const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
