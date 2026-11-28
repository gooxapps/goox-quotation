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
Configure secrets in your deployment environment (see `.env.example`):

- Cloud SQL runtime variables (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`) are injected by Cloud SQL provisioning.
- `FLUTTERWAVE_SECRET_KEY` & `FLUTTERWAVE_PUBLIC_KEY`: Required for Flutterwave checkout and server-side transaction verification.
- `FLUTTERWAVE_WEBHOOK_HASH`: Secret hash configured in your Flutterwave webhook settings (`POST /api/webhooks/flutterwave`).
- `FLUTTERWAVE_BANK_TRANSFER_ENABLED`: `"true"` or `"false"` depending on whether NGN local bank transfer is active on your merchant account.
- `INITIAL_ADMIN_EMAIL`: Optional email automatically granted `super_admin` on sign-in. Alternatively, the first signed-in Google user can claim initial Super Administrator access at `/admin` when no `super_admin` exists yet.

### Commands

```bash
npm run lint     # TypeScript type-check (tsc --noEmit)
npm run build    # Production Vite frontend build
npm run dev      # Development server on port 3000
npm run start    # Production server on port 3000
```
