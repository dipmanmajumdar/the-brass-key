import { cn } from "@/lib/utils";
import { label } from "@/lib/format";

const TONES: Record<string, string> = {
  // generic
  ACTIVE: "patina", SUCCESS: "patina", PAID: "patina", COMPLETED: "patina", APPROVED: "patina", PROCESSED: "patina", VERIFIED: "patina",
  DONE: "brass", INSPECTED: "patina", RESOLVED: "patina", SERVED: "patina", CLOSED: "neutral", PRESENT: "patina", PASS: "patina",
  CONFIRMED: "ink", CHECKED_IN: "brass", CHECKED_OUT: "neutral", ISSUED: "brass", DRAFT: "neutral", SCHEDULED: "neutral",
  PENDING: "amber", OPEN: "amber", PLACED: "amber", IN_PROGRESS: "blue", ASSIGNED: "blue", PREPARING: "blue", READY: "brass",
  CANCELLED: "neutral", NO_SHOW: "red", FAILED: "red", REJECTED: "red", BLOCKED: "red", ESCALATED: "red", ABSENT: "red", FAIL: "red",
  INACTIVE: "neutral", ON_LEAVE: "amber", LEAVE: "amber", UNPAID: "amber", POSTED_TO_ROOM: "brass", SIMULATED: "neutral", DELIVERED: "patina",
  // rooms
  VACANT: "patina", RESERVED: "blue", OCCUPIED: "brass", CLEANING: "amber", OUT_OF_SERVICE: "red",
  // priority
  LOW: "neutral", NORMAL: "neutral", HIGH: "amber", URGENT: "red",
};

const STYLES: Record<string, string> = {
  patina: "bg-patina-soft text-patina ring-patina/20",
  brass: "bg-brass-soft text-brass-deep ring-brass/25",
  ink: "bg-ink text-white ring-ink",
  amber: "bg-amber-50 text-amber-700 ring-amber-600/20",
  blue: "bg-sky-50 text-sky-700 ring-sky-600/20",
  red: "bg-rose-50 text-rose-700 ring-rose-600/20",
  neutral: "bg-muted text-muted-foreground ring-border",
};

export function StatusBadge({ status, className, children }: { status: string; className?: string; children?: React.ReactNode }) {
  const tone = TONES[status] ?? "neutral";
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.72rem] font-medium whitespace-nowrap ring-1 ring-inset", STYLES[tone], className)}>
      {children ?? label(status)}
    </span>
  );
}

export const ROOM_STATUS_DOT: Record<string, string> = {
  VACANT: "bg-patina",
  INSPECTED: "bg-emerald-500",
  RESERVED: "bg-sky-500",
  OCCUPIED: "bg-brass",
  CLEANING: "bg-amber-500",
  OUT_OF_SERVICE: "bg-rose-500",
  BLOCKED: "bg-rose-400",
};
