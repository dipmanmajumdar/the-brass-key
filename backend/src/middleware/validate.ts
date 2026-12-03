import type { Request } from "express";
import { z, type ZodType } from "zod";
import { badRequest } from "../lib/errors.js";

function format(error: z.ZodError) {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_";
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

export function parseBody<T extends ZodType>(schema: T, req: Request): z.infer<T> {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    const fields = format(result.error);
    const first = Object.entries(fields)[0];
    throw badRequest(first ? `${first[0] === "_" ? "" : `${first[0]}: `}${first[1]}` : "Invalid input", { fields });
  }
  return result.data;
}

export function parseQuery<T extends ZodType>(schema: T, req: Request): z.infer<T> {
  const result = schema.safeParse(req.query ?? {});
  if (!result.success) {
    const fields = format(result.error);
    const first = Object.entries(fields)[0];
    throw badRequest(first ? `${first[0]}: ${first[1]}` : "Invalid query", { fields });
  }
  return result.data;
}

/** Common reusable validators. */
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD date format").refine(
  (s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)),
  "Invalid date",
);
export const zId = z.coerce.number().int().positive();
export const zUuid = z.uuid("Invalid identifier");
export const zMoney = z.coerce.number().finite().nonnegative().max(10_000_000);
export const zMobile = z.string().trim().regex(/^\+?[0-9]{10,14}$/, "Enter a valid mobile number (10–14 digits)");
export const zPriority = z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]);
export const zPage = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().optional(),
});
