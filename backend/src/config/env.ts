import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

const nodeEnv = process.env.NODE_ENV ?? "development";

/** pg treats sslmode=require as verify-full; say so explicitly to keep behaviour stable and logs clean. */
const pgUrl = (url: string) => url.replace(/sslmode=(require|prefer|verify-ca)/, "sslmode=verify-full").replace(/&?channel_binding=require/, "");

export const env = {
  nodeEnv,
  isProd: nodeEnv === "production",
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: pgUrl(required("DATABASE_URL")),
  migrationUrl: pgUrl(process.env.DATABASE_URL_UNPOOLED || required("DATABASE_URL")),
  jwtSecret: required("JWT_SECRET"),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "7d",
  corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:3000")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean),
};

if (env.isProd && env.jwtSecret.length < 32) {
  throw new Error("JWT_SECRET must be at least 32 characters in production");
}
