import { format, formatDistanceToNowStrict, parseISO } from "date-fns";

const inrFmt = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const inrFmt2 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹12,345 (whole rupees) or ₹12,345.50 with `exact`. */
export const inr = (n: number | null | undefined, exact = false) => (exact ? inrFmt2 : inrFmt).format(Number(n ?? 0));

const toDate = (d: string | Date) => (typeof d === "string" ? (d.length === 10 ? parseISO(d) : new Date(d)) : d);
export const fmtDate = (d: string | Date | null | undefined, pattern = "d MMM yyyy") => (d ? format(toDate(d), pattern) : "—");
export const fmtShort = (d: string | Date | null | undefined) => fmtDate(d, "d MMM");
export const fmtDateTime = (d: string | Date | null | undefined) => fmtDate(d, "d MMM yyyy, h:mm a");
export const fmtTime = (d: string | Date | null | undefined) => fmtDate(d, "h:mm a");
export const ago = (d: string | Date | null | undefined) => (d ? `${formatDistanceToNowStrict(toDate(d))} ago` : "—");

/** CHECKED_IN → Checked in */
export const label = (s: string | null | undefined) =>
  s ? s.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "—";

export const initials = (name: string) =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");

/** Today's date in the hotel's time zone (YYYY-MM-DD). */
export const hotelToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const nightsBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export const plural = (n: number, word: string, pluralWord = `${word}s`) => `${n} ${n === 1 ? word : pluralWord}`;
