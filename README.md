# buildfast-backend

Modular authentication backend for **BuildFast**, built with Express, TypeScript, Prisma 7 (PostgreSQL), and Zod.

## Features

- **HttpOnly Cookie JWT Auth**: Dual HS256-locked JWTs (`accessToken` 1d, `refreshToken` 30d) with `sessionVersion` revocation on logout and password reset.
- **Strict Zod Validation**: All request payloads validated via `.strict()` Zod schemas (prevents mass-assignment/role injection and enforces bcrypt's 72-byte UTF-8 password limit).
- **Security Controls**: Security headers, Origin allowlist + `X-Requested-With: XMLHttpRequest` CSRF protection, and PostgreSQL-backed rate limit buckets (`RateLimitBucket`).
- **Email OTP & Google OAuth**: 6-digit `crypto.randomInt` OTPs (stored as SHA-256 hashes, 2 OTP / 8h per-user cap) via Resend and 2-step Google `tokeninfo` + `userinfo` verification.

## Setup

```bash
npm install
cp .env.example .env
# Configure DATABASE_URL, JWT secrets, RESEND_API_KEY, GOOGLE_CLIENT_ID in .env

npm run prisma:generate
npm run prisma:migrate
npm run dev
```

## Scripts

- `npm run dev` — Start development server with `tsx watch`
- `npm run typecheck` — Run TypeScript type checking (`tsc --noEmit`)
- `npm run build` — Generate Prisma Client and bundle ESM output with `tsup`
- `npm run start` — Run production bundle (`dist/server.js`)
- `npm run prisma:generate` — Generate Prisma Client
- `npm run prisma:migrate` — Run Prisma migrations
