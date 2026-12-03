import type { NextFunction, Request, Response } from "express";
import { AppError } from "../lib/errors.js";

type PgError = { code?: string; constraint?: string; detail?: string; cause?: PgError };

/** Postgres errors surface wrapped by drizzle; unwrap to the driver error. */
function pgError(err: unknown): PgError | null {
  let e = err as PgError | undefined;
  for (let i = 0; i < 3 && e; i++) {
    if (e.code && /^[0-9A-Z]{5}$/.test(e.code)) return e;
    e = e.cause;
  }
  return null;
}

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ error: { code: "NOT_FOUND", message: `No route for ${req.method} ${req.path}` } });
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if ((err as { type?: string }).type === "entity.parse.failed") {
    return res.status(400).json({ error: { code: "BAD_JSON", message: "Request body is not valid JSON" } });
  }
  const pg = pgError(err);
  if (pg?.code === "23505") {
    return res.status(409).json({
      error: { code: "DUPLICATE", message: "A record with these details already exists", details: { constraint: pg.constraint } },
    });
  }
  if (pg?.code === "23503") {
    return res.status(409).json({ error: { code: "REFERENCE", message: "This record is linked to other data and cannot be changed this way" } });
  }
  if (pg?.code === "P0001") {
    return res.status(403).json({ error: { code: "PROTECTED", message: "Audit records are immutable" } });
  }
  console.error("[error]", err);
  res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong on our side. Please try again." } });
}
