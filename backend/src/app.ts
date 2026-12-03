import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import rateLimit from "express-rate-limit";
import { sql } from "drizzle-orm";
import { env } from "./config/env.js";
import { db } from "./db/client.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";
import { authRouter, guestsRouter } from "./modules/auth.js";
import { roomsRouter } from "./modules/rooms.js";
import { reservationsRouter } from "./modules/reservations.js";
import { frontdeskRouter } from "./modules/frontdesk.js";
import { billingRouter } from "./modules/billing.js";
import { housekeepingRouter, servicesRouter } from "./modules/operations.js";
import { restaurantRouter } from "./modules/fnb.js";
import { inventoryRouter, maintenanceRouter } from "./modules/facilities.js";
import { chargesRouter, offersRouter, rolesRouter, staffRouter } from "./modules/admin.js";
import { notificationsRouter, reviewsRouter, ticketsRouter } from "./modules/engagement.js";
import { auditRouter, dashboardRouter, reportsRouter, systemRouter } from "./modules/insights.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1); // Render terminates TLS in front of the app
  app.disable("x-powered-by");
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(
    cors({
      origin(origin, cb) {
        // Allow server-to-server/no-origin requests, configured origins, and Vercel preview deployments of this project.
        if (!origin) return cb(null, true);
        const o = origin.replace(/\/$/, "");
        const ok = env.corsOrigins.includes(o) || env.corsOrigins.some((allowed) => allowed.startsWith("https://*.") && o.endsWith(allowed.slice(9)));
        cb(ok ? null : new Error(`Origin ${origin} is not allowed`), ok);
      },
      credentials: false,
      maxAge: 86_400,
    }),
  );
  app.use(compression());
  app.use(express.json({ limit: "1mb" }));

  app.get("/", (_req, res) => res.json({ name: "The Brass Key API", status: "ok", docs: "/api/health" }));
  app.get("/api/health", async (_req, res) => {
    const started = Date.now();
    try {
      await db.execute(sql`select 1`);
      res.json({ status: "ok", database: "connected", latencyMs: Date.now() - started, time: new Date().toISOString() });
    } catch (err) {
      res.status(503).json({ status: "degraded", database: "unreachable", error: (err as Error).message });
    }
  });

  const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 50, standardHeaders: "draft-8", legacyHeaders: false, message: { error: { code: "RATE_LIMITED", message: "Too many attempts. Try again in a few minutes." } } });
  const api = express.Router();
  api.use("/auth/login", authLimiter);
  api.use("/auth/register", authLimiter);
  api.use("/auth", authRouter);
  api.use("/guests", guestsRouter);
  api.use("/rooms", roomsRouter);
  api.use("/reservations", reservationsRouter);
  api.use("/frontdesk", frontdeskRouter);
  api.use("/billing", billingRouter);
  api.use("/housekeeping", housekeepingRouter);
  api.use("/services", servicesRouter);
  api.use("/restaurant", restaurantRouter);
  api.use("/inventory", inventoryRouter);
  api.use("/maintenance", maintenanceRouter);
  api.use("/staff", staffRouter);
  api.use("/roles", rolesRouter);
  api.use("/offers", offersRouter);
  api.use("/charges", chargesRouter);
  api.use("/notifications", notificationsRouter);
  api.use("/reviews", reviewsRouter);
  api.use("/tickets", ticketsRouter);
  api.use("/dashboard", dashboardRouter);
  api.use("/reports", reportsRouter);
  api.use("/audit", auditRouter);
  api.use("/system", systemRouter);
  app.use("/api", api);

  app.use(notFoundHandler);
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof Error && err.message.startsWith("Origin ")) {
      return res.status(403).json({ error: { code: "CORS", message: err.message } });
    }
    return errorHandler(err, req, res, next);
  });
  return app;
}
