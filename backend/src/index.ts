import { env } from "./config/env.js";
import { createApp } from "./app.js";
import { pool } from "./db/client.js";
import { startScheduler } from "./lib/scheduler.js";

const app = createApp();
const server = app.listen(env.port, "0.0.0.0", () => {
  console.log(`[api] The Brass Key API listening on :${env.port} (${env.nodeEnv})`);
  console.log(`[api] allowed origins: ${env.corsOrigins.join(", ")}`);
});
const timer = startScheduler();

function shutdown(signal: string) {
  console.log(`[api] ${signal} received, shutting down`);
  clearInterval(timer);
  server.close(() => pool.end().finally(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
