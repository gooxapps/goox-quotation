# GooxApps — Online Service Quotation & Invoice Generator

Production-ready web application for configuring GooxApps services and packages, toggling optional/quantifiable package features, calculating NGN and USD totals server-side, generating branded PDF quotations without an account, tracking quotations/invoices, paying approved invoices via Flutterwave, and administering the catalogue and finances.

## Architecture Overview

- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 (`src/pages/QuotationGenerator.tsx`, `src/pages/TrackAndPay.tsx`, `src/pages/AdminDashboard.tsx`)
- **Backend**: Express 4 TypeScript server (`server.ts`, `src/server/*`) serving both `/api/*` endpoints and Vite/static SPA assets on port `3000`
- **Database**: Cloud SQL for PostgreSQL via Drizzle ORM (`src/db/schema.ts`, `src/db/index.ts`, `src/db/drizzle.config.ts`)
- **Authentication & RBAC**: Firebase Authentication (Google Sign-In) with server-side ID token verification (`firebase-admin`) and role enforcement (`customer`, `staff`, `finance`, `admin`, `super_admin`)
- **Document Engine**: Server-side PDFKit generator (`src/server/pdf.ts`) generating branded GooxApps PDF quotations, invoices (with clickable Flutterwave payment link), and payment receipts
- **Payments**: Flutterwave v3 checkout + server-side transaction verification + signed webhook idempotency (`src/server/flutterwave.ts`)

## Commercial & Security Safeguards

- **Integer Minor Currency Units**: Monetary amounts are stored in kobo/cents (`bigint`) alongside explicit `currency` (`NGN` or `USD`).
- **Independent Dual-Currency Pricing**: NGN and USD catalogue prices are stored and edited separately—no silent automatic FX conversion.
- **Server-Side Price Recalculation**: `/api/public/estimate`, `/api/public/quotations/preview-pdf`, and `/api/public/quotations` compute all line items, features, add-ons, discounts, and taxes strictly from the PostgreSQL catalogue.
- **Immutable Document Snapshots**: Submitted quotations and issued invoices freeze line items, tax rates, terms, and GooxApps billing details so later catalogue edits never alter historical documents.
- **Real Flutterwave Verification**: Invoices are marked paid only after server-side verification against the Flutterwave v3 API; duplicate webhook events are blocked by `payment_webhook_events.event_id`.

## Setup & Configuration

### Environment Variables
Configure secrets in your deployment environment (Vercel Environment Variables or AI Studio Secrets — see `.env.example`):

- **Database**: Set `DATABASE_URL` (for Vercel Postgres, Neon, Supabase, or Cloud SQL URL) with automatic SSL, or use `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, and `SQL_DB_NAME` (auto-injected in AI Studio Cloud SQL).
- **Flutterwave V3**:
  - `FLUTTERWAVE_SECRET_KEY` (required for `/v3/payments` checkout and `/v3/transactions/:id/verify` server-side verification)
  - `FLUTTERWAVE_PUBLIC_KEY` and `FLUTTERWAVE_ENCRYPTION_KEY`
  - `FLUTTERWAVE_WEBHOOK_HASH`: Secret hash matching the **Secret Hash** set in your Flutterwave Dashboard -> Settings -> Webhooks. Point your Flutterwave webhook URL to `https://<your-domain>/api/webhooks/flutterwave`.
  - `FLUTTERWAVE_BANK_TRANSFER_ENABLED`: `"true"` or `"false"` depending on whether NGN local bank transfer is active on your merchant account.
- **Auth & Admin**:
  - `INITIAL_ADMIN_EMAIL`: Optional email automatically granted `super_admin` on sign-in. Alternatively, the first signed-in Google user can claim initial Super Administrator access at `/admin` when no `super_admin` exists yet.
  - `FIREBASE_SERVICE_ACCOUNT_JSON` (optional on Vercel if using custom Firebase Admin privileges).

### Deploying on Vercel

1. Connect this repository in Vercel (`vercel.json` is preconfigured for Vite static output `dist/` + Express serverless catch-all `api/[...slug].ts` + PDFKit font bundling).
2. Add the environment variables listed above (`DATABASE_URL`, `FLUTTERWAVE_SECRET_KEY`, `FLUTTERWAVE_PUBLIC_KEY`, `FLUTTERWAVE_ENCRYPTION_KEY`, `FLUTTERWAVE_WEBHOOK_HASH`, `APP_URL=https://<your-vercel-domain>`).
3. Push the PostgreSQL schema once against your production database: `npm run db:push`.
4. Add your Vercel domain to **Firebase Authentication -> Settings -> Authorized domains** so Google Sign-In works on `/admin`.
5. Set your Flutterwave Webhook URL to `https://<your-vercel-domain>/api/webhooks/flutterwave` with your `FLUTTERWAVE_WEBHOOK_HASH`.

### Commands

```bash
npm run lint     # TypeScript type-check (tsc --noEmit)
npm run build    # Production Vite frontend build
npm run db:push  # Push Drizzle schema to PostgreSQL
npm run dev      # Development server on port 3000
npm run start    # Production server on port 3000
```
