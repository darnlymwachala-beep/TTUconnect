# TTU Connect — Meet. Connect. Discover.

A full-stack student-only social discovery and private messaging platform for adult students (18+) at **Taita Taveta University (TTU), Kenya**.

## Architecture
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Firebase Google Sign-In (`signInWithPopup`)
- **Backend**: Node.js, Express, `ws` WebSockets (`/ws`), Drizzle ORM
- **Database**: PostgreSQL (Cloud SQL) with 17 relational tables and unique pair/constraint enforcement
- **Payments**: Safaricom Daraja M-Pesa STK Push integration supporting strictly separated `sandbox` and `production` modes

## Database Schema (`src/db/schema.ts`)
- `users`, `sessions`, `password_resets`
- `student_verifications`, `profiles`
- `likes` (unique `(from_user_id, to_user_id)`)
- `matches` (unique canonical `(user_low_id, user_high_id)`)
- `conversations`, `messages`, `participant_message_counters` (unique `(conversation_id, user_id)`)
- `payment_transactions`, `payment_entitlements` (unique `(user_low_id, user_high_id)`)
- `notifications`, `reports`, `blocks` (unique `(blocker_id, blocked_user_id)`)
- `administrator_accounts`, `audit_logs`

## Environment Variables
Configure secrets in your environment or AI Studio Secrets panel (never commit credentials):
- `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` (managed by Cloud SQL runtime)
- `ADMIN_PASSCODE` — Optional server-side administrator passcode (or use the one-time first-run admin claim form in the Admin Console)
- `MPESA_ENV` — `sandbox` or `production` (defaults to `sandbox`)
- `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, `MPESA_PASSKEY` — Safaricom Daraja credentials
- `MPESA_CALLBACK_URL`, `MPESA_CALLBACK_SECRET` — HTTPS callback endpoint and verification token

> **Live M-Pesa Notice**: Real M-Pesa transactions require configuring `MPESA_ENV="production"` alongside live Safaricom Daraja Paybill/Till credentials and a public HTTPS callback URL. Without live credentials, sandbox simulation mode is active for development testing.

## Scripts
- `npm run dev` — Start Express + Vite + WebSocket development server on port `3000`
- `npm run build` — Build frontend bundle to `dist/`
- `npm start` — Run production server (`tsx server.ts`)
- `npm test` — Run automated Vitest test suite (`tests/ttuConnect.test.ts`)
- `npm run lint` — TypeScript static check (`tsc --noEmit`)
