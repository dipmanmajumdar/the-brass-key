# The Brass Key — Hotel Management System

A full-stack hotel management system for a fictional heritage boutique hotel in Kolkata, built as a Software Engineering project. It implements all 30 functional requirements in the project report: guest self-service, front office, housekeeping, restaurant, maintenance, inventory, billing, analytics and administration.

| Layer | Technology | Hosting |
|---|---|---|
| Frontend | Next.js 16 (App Router), TypeScript, Tailwind CSS 4, shadcn/ui, Recharts, Motion | Vercel |
| Backend | Node.js, Express 5, TypeScript, Zod validation, JWT auth | Render (Singapore) |
| Database | PostgreSQL with Drizzle ORM and SQL migrations | Neon (Singapore) |

PostgreSQL was chosen over MongoDB because the domain is highly relational (guests → reservations → stays → folios → invoices → payments → refunds), and correctness depends on transactions, foreign keys, unique constraints and row locks. Examples: preventing double-booking, duplicate check-in and duplicate charge posting.

## Demo accounts

All demo accounts use the password **`BrassKey@2026`**. The sign-in page also has one-click buttons for each role.

| Role | Email | Sees |
|---|---|---|
| Guest | guest@brasskey.test | Website, own bookings, in-stay requests and dining, invoices, reviews, complaints |
| Receptionist | reception@brasskey.test | Front desk, reservations, rooms, guests, billing, requests |
| Housekeeping | housekeeping@brasskey.test | Own task board, room status, maintenance reporting |
| Restaurant | restaurant@brasskey.test | Orders, POS, menu, stock |
| Maintenance | maintenance@brasskey.test | Work orders, room status, stock |
| Manager | manager@brasskey.test | All operations, refunds approval, reports, audit |
| Administrator | admin@brasskey.test | Everything, including roles, settings and backups |

Payments go through a **sandbox gateway**: card `4242 4242 4242 4242` (any future expiry) is approved, `4000 0000 0000 0002` is declined, and UPI IDs starting with `fail` are declined. No real money moves, and only the last four card digits are stored.

## Functional requirements coverage

| FR | Where |
|---|---|
| 1.1 Registration · 1.2 Login · 1.3 Profile | `/register`, `/login`, `/account/profile`; email verification code, account lockout after failed logins, ID document validation |
| 1.4 Room search | `/rooms` (dates, party size, amenities, price bands) → live availability |
| 1.5 Room & rate management | Console → Rooms & rates (room types, seasonal rates with overlap checks, room records) |
| 1.6 Inventory & blocking | Console → Room board → Block; blocks exclude rooms from availability |
| 1.7 Reservation creation | `/rooms/[id]` → `/book`; offers, GST slabs, deposit, overbooking protection (row locks) |
| 1.8 Modification & cancellation | Guest reservation page / console; cancellation policy, fees, history of previous values |
| 1.9 Check-in · 1.10 Room assignment | Console → Front desk (ID, room readiness, deposit, walk-ins, no double assignment) |
| 1.11 Check-out · 1.12 Invoicing | Front desk → Folio; itemised GST invoice, late check-out fee, printable invoice `/invoice/[id]` |
| 1.13 Payments · 1.14 Refunds & deposits | Sandbox gateway, idempotency, refund requests with manager approval |
| 1.15 Housekeeping · 1.16 Room status | Housekeeping board (assign → start → done → inspect); room status state machine with history |
| 1.17 Guest service requests | Guest in-stay page and Console → Guest requests (routing, assignment, charges to folio) |
| 1.18 Restaurant | Console → Restaurant (kitchen queue, POS, menu); room-charge orders post to the folio |
| 1.19 Inventory | Console → Inventory (receipts, issues, adjustments, low-stock alerts, suppliers) |
| 1.20 Maintenance | Console → Maintenance (out-of-service → repair → housekeeping → supervisor closure) |
| 1.21 Staff & shifts · 1.22 Roles | Console → Staff & shifts (weekly roster, attendance); Roles & access (editable permissions) |
| 1.23 Promotions | Console → Offers; `/offers` |
| 1.24 Notifications | Bell menu, `/account/notifications`, Console → Notifications (broadcasts, delivery log) |
| 1.25 Reviews · 1.26 Complaints | Post-stay review with moderation; ticket threads with escalation |
| 1.27 Reports | Console → Reports (9 reports, charts, CSV export, print) |
| 1.28 Audit log | Console → Audit log; a database trigger makes audit records append-only |
| 1.29 Taxes & charges | Console → Taxes & charges (GST slabs, extra person, late check-out) |
| 1.30 Configuration & backup | Console → Settings & backup (validated settings, scheduled and manual verified backups) |

Email and SMS copies of notifications are recorded as **simulated** deliveries, because no messaging provider is connected; the in-app notifications are delivered for real.

## Project structure

```
backend/                Express API
  src/db/               schema (data stores D1–D14), client, migrate, seed
  src/lib/              pricing & availability, billing, gateway, room-status rules, audit, notifications
  src/modules/          route modules per functional area
  drizzle/              SQL migrations (incl. audit immutability trigger)
  tests/e2e.ts          62 end-to-end API tests
frontend/               Next.js app
  src/app/(site)/       public website and guest account
  src/app/console/      staff console (permission-aware)
  src/components/       shared, site and console components (shadcn/ui based)
render.yaml             Render blueprint for the API
.github/workflows/      keep-alive ping for Render's free tier
```

## Running locally

Requirements: Node.js 20+ and a PostgreSQL database (a Neon connection string works).

```bash
# API
cd backend
cp .env.example .env        # set DATABASE_URL and JWT_SECRET
npm install
npm run db:migrate
npm run db:seed             # demo data relative to today; add -- --reset to wipe first
npm run dev                 # http://localhost:4000

# Web
cd ../frontend
cp .env.example .env.local  # NEXT_PUBLIC_API_URL=http://localhost:4000
npm install
npm run dev                 # http://localhost:3000
```

Checks: `npm run typecheck` and `npm test` (API running) in `backend`; `npx eslint src` and `npm run build` in `frontend`.

## Deployment

1. **Database (Neon):** create a project in the Singapore region and copy the pooled and direct connection strings.
2. **API (Render):** create a Blueprint from this repository (`render.yaml`). Set `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and `CORS_ORIGINS` (the Vercel URL). On start, the service applies migrations and seeds demo data if the database is empty.
3. **Web (Vercel):** import the repository with root directory `frontend` and set `NEXT_PUBLIC_API_URL` to the Render URL.
4. **Keep-alive:** set the repository variable `API_HEALTH_URL` to `https://<render-service>/api/health` so the GitHub Action keeps the free instance awake. The website also shows a "waking the server" notice if the API is cold.
