import pg from "pg";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { env } from "../config/env.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// Works from both src/db (tsx) and dist/db (compiled).
const migrationsFolder = path.resolve(here, "../../drizzle");

async function main() {
  const pool = new pg.Pool({ connectionString: env.migrationUrl, ssl: { rejectUnauthorized: true }, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder });
    console.log("[migrate] database schema is up to date");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("[migrate] failed:", err);
  process.exit(1);
});
