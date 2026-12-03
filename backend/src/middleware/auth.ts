import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import { env } from "../config/env.js";
import { db } from "../db/client.js";
import { roles, users } from "../db/schema.js";
import { forbidden, unauthorized } from "../lib/errors.js";
import type { Permission } from "../lib/permissions.js";

export type AuthUser = {
  id: string;
  fullName: string;
  email: string;
  role: string;
  permissions: string[];
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

type TokenPayload = { sub: string; role: string };

export function signToken(userId: string, role: string): string {
  return jwt.sign({ sub: userId, role } satisfies TokenPayload, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn as jwt.SignOptions["expiresIn"],
  });
}

// Role → permissions cache (short TTL so permission edits take effect quickly).
let roleCache: { at: number; map: Map<string, string[]> } | null = null;
export function invalidateRoleCache() {
  roleCache = null;
}
export async function permissionsFor(roleKey: string): Promise<string[]> {
  if (!roleCache || Date.now() - roleCache.at > 30_000) {
    const rows = await db.select().from(roles);
    roleCache = { at: Date.now(), map: new Map(rows.map((r) => [r.key, r.permissions])) };
  }
  return roleCache.map.get(roleKey) ?? [];
}

async function resolveUser(req: Request): Promise<AuthUser | null> {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  let payload: TokenPayload;
  try {
    payload = jwt.verify(header.slice(7), env.jwtSecret) as TokenPayload;
  } catch {
    throw unauthorized("Your session has expired. Please sign in again.");
  }
  const [user] = await db
    .select({ id: users.id, fullName: users.fullName, email: users.email, role: users.roleKey, status: users.accountStatus })
    .from(users)
    .where(eq(users.id, payload.sub));
  if (!user) throw unauthorized("Account no longer exists");
  if (user.status !== "ACTIVE") throw unauthorized(`Account is ${user.status.toLowerCase()}`);
  return { id: user.id, fullName: user.fullName, email: user.email, role: user.role, permissions: await permissionsFor(user.role) };
}

/** Attaches req.user when a valid token is present; never rejects anonymous requests. */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    req.user = (await resolveUser(req)) ?? undefined;
    next();
  } catch (err) {
    next(err);
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const user = await resolveUser(req);
    if (!user) throw unauthorized();
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export const hasPerm = (user: AuthUser | undefined, ...perms: Permission[]) =>
  !!user && perms.some((p) => user.permissions.includes(p));

/** Requires authentication plus at least one of the listed permissions. */
export function requirePerm(...perms: Permission[]) {
  return [
    requireAuth,
    (req: Request, _res: Response, next: NextFunction) => {
      if (!hasPerm(req.user, ...perms)) return next(forbidden());
      next();
    },
  ];
}

/** Staff = any role other than GUEST. */
export const isStaff = (user?: AuthUser) => !!user && user.role !== "GUEST";

export function me(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
