# buildfast-backend

Modular REST API backend for **BuildFast**, built with **Express 5**, **TypeScript**, **Prisma 7** (PostgreSQL), **Zod v4**, **Resend**, and **Stripe**.

It provides HttpOnly cookie-based JWT authentication, email OTP verification and password reset, Google OAuth login, user profile management, and Stripe subscription billing.

---

## Features

- **HttpOnly Cookie JWT Auth**: Dual HS256-locked JWTs (`accessToken` default `1d`, `refreshToken` default `30d`) with `sessionVersion` revocation on logout and password reset.
- **Email OTP & Password Reset**: 6-digit OTPs sent via Resend, stored as context-bound HMAC-SHA256 hashes with 30-minute expiry, 5 max verification attempts, 60-second resend cooldown, and PostgreSQL advisory-locked per-email limits (`5/hour`, `10/day`) plus per-IP limits (`20/hour` send, `30/10min` verify).
- **Google OAuth**: Backend verification of Google access tokens via `/api/auth/google`.
- **User Profiles**: Authenticated profile retrieval (`GET /api/users/me`) and updates (`PUT /api/users/my-profile`) with strict allowlisted fields.
- **Stripe Subscription Billing**: Plans (`STARTER` $0, `PRO` $29/mo, `BUSINESS` $79/mo) with Checkout Sessions, plan changes, checkout session verification, subscription status, invoice listing, and raw-body webhook handling.
- **Security Controls**:
  - Security response headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Content-Security-Policy`, `Permissions-Policy`, `Cache-Control: no-store`, and `Strict-Transport-Security` in production)
  - Origin allowlist (`APP_URL`) and `X-Requested-With: XMLHttpRequest` CSRF protection on state-changing requests
  - PostgreSQL-backed rate limit buckets (`RateLimitBucket`) suitable for multi-instance / serverless deployments
  - Strict Zod `.strict()` request schemas to reject unexpected fields and mass-assignment attempts
  - Production environment variable validation at startup (`src/app/config/index.ts`)

---

## Tech Stack

- **Runtime & Framework**: Node.js, Express 5, TypeScript 6
- **Database & ORM**: PostgreSQL, Prisma 7 (`@prisma/adapter-pg`, `pg`)
- **Validation**: Zod v4
- **Auth & Security**: `jsonwebtoken`, `bcrypt`, `cookie-parser`, `cors`, Node `crypto`
- **Payments & Email**: Stripe SDK (`stripe`), Resend (`resend`)
- **Build & Dev**: `tsx`, `tsup`, Node test runner (`tsx --test`)

---

## Project Structure

```text
prisma/
  schema/
    schema.prisma        # Prisma generator & PostgreSQL datasource
    enum.prisma          # Role, ActiveStatus, SubscriptionStatus, SubscriptionPlan
    user.prisma          # User model
    subscription.prisma  # Subscription model (1:1 with User)
    security.prisma      # RateLimitBucket model
src/
  server.ts              # Entry point
  app.ts                 # Express app, middleware, raw webhook parser, routes
  app/
    config/              # Env validation (index.ts) & OTP limits (otp.config.ts)
    errorHelpers/        # HttpError class
    lib/                 # Prisma client instance
    middleware/          # auth, security, validateRequest, errorHandler
    module/
      auth/              # Login, Google OAuth, refresh, logout, OTP, password reset
        __tests__/       # emailVerification.test.ts
      user/              # Register, get profile, update profile
      payments/stripe/   # Checkout, change-plan, verify-session, status, invoices, webhook
    routes/              # API router aggregator (/api)
    shared/              # catchAsync, sendResponse
    utils/               # jwt, email.service (Resend + hashOtp), publicUser, zodHelpers
```

---

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Fill in the required variables in `.env` (see table below).

### 3. Generate Prisma Client and run migrations

```bash
npm run prisma:generate
npm run prisma:migrate
```

### 4. Start the development server

```bash
npm run dev
```

The API runs on `http://localhost:5050` by default. Health check: `GET /` returns `{ "service": "BuildFast API", "status": "ok" }`.

### 5. Local Stripe webhook forwarding (optional)

```bash
npm run stripe:webhook
```

This runs `stripe listen --forward-to localhost:5050/api/payments/stripe/webhook`.

---

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `PORT` | No | `5050` | Server port |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` |
| `DATABASE_URL` | Prod | — | PostgreSQL connection string |
| `APP_URL` | Prod | `http://localhost:3050` | Allowed frontend origin(s), comma-separated for CORS/CSRF |
| `BCRYPT_SALT_ROUNDS` | No | `10` | Salt rounds for bcrypt (4–15) |
| `JWT_ACCESS_SECRET` | Prod (32+ chars) | dev fallback | Secret for signing `accessToken` |
| `JWT_REFRESH_SECRET` | Prod (32+ chars) | dev fallback | Secret for signing `refreshToken` |
| `JWT_ACCESS_EXPIRES_IN` | No | `1d` | Access token TTL |
| `JWT_REFRESH_EXPIRES_IN` | No | `30d` | Refresh token TTL |
| `GOOGLE_CLIENT_ID` | No | `""` | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | No | `""` | Google OAuth client secret |
| `RESEND_API_KEY` | No | `""` | Resend API key for OTP & billing emails |
| `SENDER_EMAIL` | No | `no-reply@buildfast.com` | Verified sender address |
| `STRIPE_SECRET_KEY` | No | `""` | Stripe secret key |
| `STRIPE_WEBHOOK_SECRET` | No | `""` | Stripe webhook signing secret |
| `STRIPE_PRO_PRICE_ID` | No | `""` | Stripe Price ID for the Pro plan |
| `STRIPE_BUSINESS_PRICE_ID` | No | `""` | Stripe Price ID for the Business plan |
| `RATE_LIMIT_HASH_SECRET` | No | falls back to JWT secret | HMAC secret for hashing rate-limit bucket keys |
| `OTP_HMAC_SECRET` | No (32+ chars if set in prod) | falls back to rate-limit/JWT secret | Optional dedicated HMAC secret for OTP hashing |
| `COOKIE_SAME_SITE` | No | `lax` | `lax`, `strict`, or `none` (use `none` only for cross-site HTTPS) |
| `TRUST_PROXY` | No | `0` | Set `1` behind a reverse proxy (auto-enabled when `VERCEL=1`) |

---

## API Reference

All routes are prefixed with `/api`. State-changing browser requests must include a matching `Origin` (if sent) and the `X-Requested-With: XMLHttpRequest` header. A global mutation limit of `90 req/min` per IP applies to non-read `/api` requests.

### Users (`/api/users`)

| Method | Endpoint | Auth | Rate Limit | Description |
| --- | --- | --- | --- | --- |
| `POST` | `/api/users/register` | Public | 20/hr OTP IP, 5/hr register | Register a new user and send verification OTP |
| `GET` | `/api/users/me` | `USER`, `ADMIN` | — | Get current authenticated user profile |
| `PUT` | `/api/users/my-profile` | `USER`, `ADMIN` | — | Update allowed profile fields (`name`, `username`, `profilePhoto`, `bio`, `website`, `location`) |

### Auth (`/api/auth`)

| Method | Endpoint | Auth | Rate Limit | Description |
| --- | --- | --- | --- | --- |
| `POST` | `/api/auth/login` | Public | 10/min | Sign in with email and password, sets HttpOnly cookies |
| `POST` | `/api/auth/google` | Public | 10/min | Sign in with Google OAuth access token |
| `POST` | `/api/auth/refresh-token` | Cookie | 30/min | Rotate access and refresh tokens |
| `POST` | `/api/auth/logout` | Public/Cookie | — | Clear auth cookies and bump `sessionVersion` |
| `POST` | `/api/auth/verify-email` | Public | 30/10min IP | Verify email address using 6-digit OTP |
| `POST` | `/api/auth/resend-verification-otp` | Public | 20/hr IP + per-email limits | Resend email verification OTP |
| `POST` | `/api/auth/forgot-password` | Public | 4/hr | Request a password reset OTP |
| `POST` | `/api/auth/reset-password` | Public | 10/min | Reset password with OTP and invalidate sessions |

### Stripe Payments (`/api/payments/stripe`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/payments/stripe/checkout` | `USER`, `ADMIN` | Create a Stripe Checkout session (`PRO` or `BUSINESS`) |
| `POST` | `/api/payments/stripe/change-plan` | `USER`, `ADMIN` | Switch subscription plan (`STARTER`, `PRO`, or `BUSINESS`) |
| `POST` | `/api/payments/stripe/verify-session` | `USER`, `ADMIN` | Verify a completed Stripe Checkout session (`cs_...`) |
| `GET` | `/api/payments/stripe/status` | `USER`, `ADMIN` | Get current user's subscription status |
| `GET` | `/api/payments/stripe/invoices` | `USER`, `ADMIN` | List current user's Stripe invoices |
| `POST` | `/api/payments/stripe/webhook` | Stripe signature | Raw JSON body webhook handler |

Handled Stripe webhook events:
- `checkout.session.completed`
- `invoice.paid`
- `invoice.payment_action_required`
- `invoice.payment_failed`
- `customer.subscription.updated`
- `customer.subscription.deleted`

---

## Scripts

| Script | Command | Description |
| --- | --- | --- |
| `npm run dev` | `tsx watch ./src/server.ts` | Start dev server with watch mode |
| `npm run typecheck` | `tsc --noEmit` | Run TypeScript type checking |
| `npm run test` | `tsx --test src/app/module/auth/__tests__/emailVerification.test.ts` | Run email verification unit tests |
| `npm run build` | `prisma generate && tsup` | Generate Prisma Client and bundle ESM output |
| `npm run start` | `node dist/server.js` | Run compiled production build |
| `npm run prisma:generate` | `prisma generate` | Generate Prisma Client |
| `npm run prisma:migrate` | `prisma migrate dev` | Run Prisma development migrations |
| `npm run stripe:webhook` | `stripe listen --forward-to localhost:5050/api/payments/stripe/webhook` | Forward Stripe test webhooks locally |
