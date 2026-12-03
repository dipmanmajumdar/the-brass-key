import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { env } from "../config/env.js";
import * as schema from "./schema.js";

export const pool = new pg.Pool({
  connectionString: env.databaseUrl,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 15_000,
  ssl: env.databaseUrl.includes("localhost") ? undefined : { rejectUnauthorized: true },
});

pool.on("error", (err) => {
  console.error("[db] idle client error", err.message);
});

export const db = drizzle(pool, { schema });
export type DB = typeof db;
/** Either the root db or a transaction handle. */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0] | DB;
