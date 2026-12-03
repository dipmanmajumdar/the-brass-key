import crypto from "node:crypto";

/**
 * Sandbox payment gateway (external entity "Payment Gateway" in the context DFD).
 * No real money moves. Behaviour is deterministic so it can be demonstrated:
 *   card ending 0002 → declined, card ending 0069 → gateway timeout, UPI id starting "fail" → declined,
 *   anything else valid → approved.
 */
export type ChargeRequest = {
  amount: number;
  method: "CARD" | "UPI" | "CASH" | "NET_BANKING";
  cardNumber?: string;
  cardExpiry?: string;
  upiId?: string;
  bank?: string;
};

export type ChargeResult =
  | { ok: true; gatewayRef: string; instrument: string }
  | { ok: false; reason: string; instrument: string };

function luhn(num: string): boolean {
  let total = 0;
  let double = false;
  for (let i = num.length - 1; i >= 0; i--) {
    let d = Number(num[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    total += d;
    double = !double;
  }
  return total % 10 === 0;
}

function brand(num: string) {
  if (num.startsWith("4")) return "Visa";
  if (/^5[1-5]/.test(num)) return "Mastercard";
  if (/^3[47]/.test(num)) return "Amex";
  if (/^(60|65|81|82)/.test(num)) return "RuPay";
  return "Card";
}

const ref = (prefix: string) => `${prefix}_${crypto.randomBytes(8).toString("hex")}`;

export function validateInstrument(req: ChargeRequest): string | null {
  if (req.method === "CARD") {
    const num = (req.cardNumber ?? "").replace(/\s+/g, "");
    if (!/^\d{13,19}$/.test(num) || !luhn(num)) return "Invalid card number";
    const m = /^(\d{2})\/(\d{2})$/.exec(req.cardExpiry ?? "");
    if (!m) return "Card expiry must be MM/YY";
    const month = Number(m[1]);
    const year = 2000 + Number(m[2]);
    const now = new Date();
    if (month < 1 || month > 12 || year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1))
      return "Card has expired";
  }
  if (req.method === "UPI" && !/^[\w.-]{2,}@[a-z]{2,}$/i.test(req.upiId ?? "")) return "Invalid UPI ID";
  if (req.method === "NET_BANKING" && !req.bank) return "Select a bank";
  return null;
}

export async function charge(req: ChargeRequest): Promise<ChargeResult> {
  if (req.method === "CASH") return { ok: true, gatewayRef: ref("cash"), instrument: "Cash at desk" };
  if (req.method === "CARD") {
    const num = (req.cardNumber ?? "").replace(/\s+/g, "");
    const instrument = `${brand(num)} •• ${num.slice(-4)}`;
    if (num.endsWith("0002")) return { ok: false, reason: "Card declined by issuing bank", instrument };
    if (num.endsWith("0069")) return { ok: false, reason: "Payment gateway timed out. No amount was charged.", instrument };
    return { ok: true, gatewayRef: ref("ch"), instrument };
  }
  if (req.method === "UPI") {
    const instrument = `UPI • ${req.upiId}`;
    if (req.upiId!.toLowerCase().startsWith("fail")) return { ok: false, reason: "UPI collect request was declined", instrument };
    return { ok: true, gatewayRef: ref("upi"), instrument };
  }
  return { ok: true, gatewayRef: ref("nb"), instrument: `Net banking • ${req.bank}` };
}

export async function refund(amount: number, originalRef: string | null): Promise<{ ok: true; gatewayRef: string }> {
  void amount;
  void originalRef;
  return { ok: true, gatewayRef: ref("re") };
}
